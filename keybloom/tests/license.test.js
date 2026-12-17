/* KeyBloom license client tests. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const https = require('node:https');
const { EventEmitter } = require('node:events');
const { LicenseController, normalizeKey, validateOrigin, deviceHashFromGuid, createKeyStore, requestJson } = require('../desktop/license.cjs');

const origin = 'https://keybloom-license.example.workers.dev';
const device = 'a'.repeat(64);
const key = `KB-${['1234ABCD', 'AABBCCDD', 'ABCDEF12', '10203040', 'FACEB00C'].join('-')}`;
function memoryStore(initial = null, persistence = true) {
  let value = initial;
  return { async load() { return value; }, async save(next) { value = next; return persistence; }, async clear() { value = null; return true; }, value() { return value; } };
}

test('service origin, key format, and device fingerprint are strictly bounded', () => {
  assert.equal(validateOrigin(`${origin}/`), origin);
  for (const bad of ['', 'http://example.com', 'https://user:pass@example.com', 'https://example.com/x', 'https://example.com?x=1', 'https://localhost', 'https://127.0.0.1', 'https://[::1]', 'https://service.local', 'https://host.invalid:444']) assert.throws(() => validateOrigin(bad), undefined, bad);
  assert.throws(() => validateOrigin('https://service.invalid', { production: true }));
  assert.equal(validateOrigin(origin, { production: true }), origin);
  assert.equal(normalizeKey(key.toLowerCase().replaceAll('-', ' ')), key);
  assert.equal(normalizeKey('anything'), null);
  const guid = '7a9571f7-8a77-4a6d-88f9-2ff3efba1111';
  const fingerprint = deviceHashFromGuid(guid);
  assert.match(fingerprint, /^[a-f0-9]{64}$/);
  assert.equal(fingerprint, deviceHashFromGuid(guid.toUpperCase()));
  assert.ok(!fingerprint.includes(guid));
  assert.throws(() => deviceHashFromGuid('not-a-machine-guid'));
});

test('encrypted key storage survives a restart but never saves a key when encryption is unavailable', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'keybloom-key-store-'));
  const secure = { isEncryptionAvailable: () => true, encryptString: (value) => Buffer.from([...Buffer.from(value)].map((byte) => byte ^ 0xa5)), decryptString: (value) => Buffer.from([...value].map((byte) => byte ^ 0xa5)).toString() };
  try {
    const store = createKeyStore(secure, dir);
    assert.equal(await store.save(key), true);
    const bytes = await readFile(path.join(dir, 'keybloom-license.bin'));
    assert.ok(!bytes.includes(Buffer.from(key)));
    assert.equal(await createKeyStore(secure, dir).load(), key);
    assert.equal(await store.clear(), true);
    assert.equal(await createKeyStore(secure, dir).load(), null);
    const unavailable = createKeyStore({ isEncryptionAvailable: () => false }, dir);
    assert.equal(await unavailable.save(key), false);
    assert.equal(await unavailable.load(), key, 'the key remains available only in this process');
    assert.equal(await createKeyStore(secure, dir).load(), null);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('trial, activation, revalidation, release and expiry never expose the key', async () => {
  const store = memoryStore(), seen = [], requests = [];
  let expired = false, revoked = false;
  const controller = new LicenseController({ origin, store, getDeviceId: async () => device, notify: (state) => seen.push(state),
    transport: async (_origin, action, payload) => {
      requests.push({ action, ...payload });
      if (action === 'status') return payload.key ? { status: revoked ? 'invalid_license' : 'licensed' } : { status: expired ? 'trial_expired' : 'trial', trial_expires_at: '2030-01-31T00:00:00.000Z', server_time: expired ? '2030-01-31T00:00:00.000Z' : '2030-01-01T00:00:00.000Z' };
      if (action === 'activate') return { status: 'licensed' };
      if (action === 'deactivate') return { status: 'released' };
      throw new Error('unexpected request');
    },
  });
  assert.equal((await controller.init()).phase, 'trial');
  assert.equal(controller.snapshot().allowed, true);
  assert.equal((await controller.activate('bad key')).notice, 'invalid_format');
  assert.equal((await controller.activate(key)).phase, 'licensed');
  assert.equal(store.value(), key);
  assert.equal((await controller.activate(key)).notice, 'release_first');
  assert.equal((await controller.check()).phase, 'licensed');
  expired = true;
  assert.equal((await controller.release()).phase, 'trial_expired');
  assert.equal(store.value(), null);
  assert.equal(controller.snapshot().allowed, false);
  assert.ok(requests.every((request) => request.device === device));
  assert.ok(!JSON.stringify(seen).includes(key), 'IPC-visible state and events never contain a key');
});

test('offline and revoked licenses fail closed and retries can recover', async () => {
  const store = memoryStore(key), notifications = [];
  let status = 'offline';
  const controller = new LicenseController({ origin, store, getDeviceId: async () => device, notify: (value) => notifications.push(value),
    transport: async (_origin, _action, payload) => {
      if (status === 'offline') throw new Error('network failure');
      if (payload.key) return { status };
      return { status: 'trial_expired', trial_expires_at: '2030-01-31T00:00:00.000Z', server_time: '2030-02-01T00:00:00.000Z' };
    },
  });
  assert.equal((await controller.init()).phase, 'offline');
  assert.equal(controller.snapshot().allowed, false);
  status = 'licensed'; assert.equal((await controller.check()).allowed, true);
  status = 'invalid_license'; assert.equal((await controller.check()).phase, 'invalid_license');
  assert.equal((await controller.useTrial()).phase, 'trial_expired');
  assert.equal(store.value(), null);
  assert.ok(!JSON.stringify(notifications).includes(key));
  const missingDevice = new LicenseController({ origin, store: memoryStore(), getDeviceId: async () => { throw new Error('registry unavailable'); } });
  assert.equal((await missingDevice.init()).phase, 'device_error');
  const unconfigured = new LicenseController({ origin: null, store: memoryStore(), getDeviceId: () => { throw new Error('must not access device'); } });
  assert.equal((await unconfigured.init()).phase, 'unconfigured');
});

test('invalid keys do not overwrite a trial and unsaved activation is explicitly reported', async () => {
  const store = memoryStore(null, false);
  const controller = new LicenseController({ origin, store, getDeviceId: async () => device,
    transport: async (_origin, action) => action === 'status' ? { status: 'trial', trial_expires_at: '2030-01-31T00:00:00.000Z', server_time: '2030-01-01T00:00:00.000Z' } : { error: 'invalid_or_in_use' },
  });
  await controller.init();
  assert.equal((await controller.activate(key)).notice, 'invalid_or_in_use');
  assert.equal(controller.snapshot().allowed, true);
  assert.equal(store.value(), null);
  controller.transport = async () => ({ status: 'licensed' });
  const activated = await controller.activate(key);
  assert.equal(activated.phase, 'licensed');
  assert.equal(activated.persistent, false);
  assert.equal(activated.notice, 'session_only');
});

test('license HTTP transport pins routes, rejects redirects and bounds responses', async () => {
  const original = https.request;
  let status = 200, text = '{"status":"trial"}', requested;
  https.request = (url, options, callback) => {
    requested = { url: url.href, options };
    const request = new EventEmitter();
    request.end = () => process.nextTick(() => {
      const res = new EventEmitter();
      res.statusCode = status; res.headers = { 'content-type': 'application/json' }; res.destroy = () => {};
      callback(res); res.emit('data', Buffer.from(text)); res.emit('end');
    });
    request.destroy = () => request.emit('error', new Error('timeout'));
    return request;
  };
  try {
    assert.equal((await requestJson(origin, 'status', { device })).status, 'trial');
    assert.equal(requested.url, `${origin}/v1/status`);
    assert.equal(requested.options.method, 'POST');
    status = 302; text = '{"status":"licensed"}';
    await assert.rejects(requestJson(origin, 'status', { device }), /unavailable/);
    status = 200; text = 'x'.repeat(9000);
    await assert.rejects(requestJson(origin, 'status', { device }), /too large/);
    await assert.rejects(requestJson(origin, '../admin', {}), /Invalid request/);
    await assert.rejects(requestJson('http://evil.example', 'status', {}));
  } finally { https.request = original; }
});

test('server-based trial expires after thirty days even if the app stays open', async () => {
  let elapsed = 0, scheduled = null;
  const events = [];
  const controller = new LicenseController({ origin, store: memoryStore(), getDeviceId: async () => device, monotonic: () => elapsed,
    setTimer: (callback, delay) => { scheduled = { callback, delay }; return scheduled; }, clearTimer: () => { scheduled = null; },
    notify: (state) => events.push(state), transport: async () => ({ status: 'trial', server_time: '2030-01-01T00:00:00.000Z', trial_expires_at: '2030-01-31T00:00:00.000Z' }),
  });
  await controller.init();
  assert.equal(controller.allowPractice(), true);
  assert.equal(scheduled.delay, 0x7fffffff, 'long trials split the system timer into safe chunks');
  elapsed = 0x7fffffff; scheduled.callback();
  assert.equal(controller.allowPractice(), true);
  assert.equal(scheduled.delay, 30 * 86400000 - 0x7fffffff);
  elapsed = 30 * 86400000;
  assert.equal(controller.allowPractice(), false);
  assert.equal(controller.snapshot().phase, 'trial_expired');
  assert.ok(events.some((state) => state.phase === 'trial_expired' && !state.allowed));
  const invalid = new LicenseController({ origin, store: memoryStore(), getDeviceId: async () => device,
    transport: async () => ({ status: 'trial', server_time: '2030-01-01T00:00:00.000Z', trial_expires_at: '2031-01-01T00:00:00.000Z' }) });
  assert.equal((await invalid.init()).phase, 'offline', 'implausibly long trial responses fail closed');
});

test('a later network failure does not end an already validated session, but the next launch still requires validation', async () => {
  const store = memoryStore(); let online = true;
  const transport = async (_origin, action, payload) => {
    if (!online) throw new Error('disconnected');
    if (action === 'status' && payload.key) return { status: 'licensed' };
    if (action === 'status') return { status: 'trial', server_time: '2030-01-01T00:00:00.000Z', trial_expires_at: '2030-01-31T00:00:00.000Z' };
    return { status: 'licensed' };
  };
  const make = () => new LicenseController({ origin, store, getDeviceId: async () => device, transport });
  const controller = make();
  assert.equal((await controller.init()).phase, 'trial');
  online = false;
  assert.equal((await controller.activate(key)).phase, 'trial');
  assert.equal(controller.snapshot().allowed, true);
  assert.equal(controller.snapshot().notice, 'offline');
  online = true;
  assert.equal((await controller.activate(key)).phase, 'licensed');
  online = false;
  assert.equal((await controller.release()).phase, 'licensed');
  assert.equal(controller.snapshot().allowed, true);
  const reopened = make();
  assert.equal((await reopened.init()).phase, 'offline');
  assert.equal(reopened.snapshot().allowed, false);
});

test('a completed release cannot remain licensed if the follow-up trial check fails', async () => {
  const store = memoryStore(key);
  const controller = new LicenseController({ origin, store, getDeviceId: async () => device,
    transport: async (_origin, action, payload) => {
      if (action === 'deactivate') return { status: 'released' };
      if (payload.key) return { status: 'licensed' };
      throw new Error('connection dropped after release');
    },
  });
  assert.equal((await controller.init()).phase, 'licensed');
  const result = await controller.release();
  assert.equal(result.phase, 'offline');
  assert.equal(result.allowed, false);
  assert.equal(result.registered, false);
  assert.equal(result.notice, 'released_offline');
  assert.equal(store.value(), null);
});
