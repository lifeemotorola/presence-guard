/* KeyBloom licensing API tests. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handle, normalizeKey, TRIAL_MS } from '../src/service.mjs';

const token = 'this-is-a-long-test-admin-token-not-for-production';
const deviceA = 'a'.repeat(64), deviceB = 'b'.repeat(64);
function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../migrations/0001_license.sql', import.meta.url), 'utf8'));
  const binding = { prepare(sql) {
    let params = [];
    return { bind(...values) { params = values; return this; },
      async run() { const result = db.prepare(sql).run(...params); return { meta: { changes: Number(result.changes) } }; },
      async first() { return db.prepare(sql).get(...params) || null; },
    };
  } };
  let now = Date.UTC(2026, 0, 1), rateAllowed = true;
  const env = { DB: binding, ADMIN_TOKEN: token, RATE_LIMITER: { async limit() { return { success: rateAllowed }; } } };
  const call = async (route, body = {}, { admin = false, auth, method = 'POST', raw, headers = {} } = {}) => {
    const request = new Request(`https://license.example${route}`, { method, headers: {
      'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.15',
      ...(admin || auth !== undefined ? { authorization: `Bearer ${auth ?? token}` } : {}), ...headers,
    }, ...(method === 'GET' ? {} : { body: raw ?? JSON.stringify(body) }) });
    const res = await handle(request, env, { now: () => now });
    return { status: res.status, body: await res.json(), headers: res.headers };
  };
  return { db, env, call, time(value) { now = value; }, now() { return now; }, rate(value) { rateAllowed = value; }, close() { db.close(); } };
}

test('trials use server time, remain tied to a computer, and expire at thirty days', async () => {
  const f = fixture();
  try {
    const start = f.now();
    const first = await f.call('/v1/status', { device: deviceA });
    assert.equal(first.status, 200);
    assert.equal(first.body.status, 'trial');
    assert.equal(first.body.trial_expires_at, new Date(start + TRIAL_MS).toISOString());
    assert.equal(first.headers.get('cache-control'), 'no-store');
    f.time(start + TRIAL_MS - 1);
    assert.equal((await f.call('/v1/status', { device: deviceA })).body.status, 'trial');
    f.time(start + TRIAL_MS);
    assert.equal((await f.call('/v1/status', { device: deviceA })).body.status, 'trial_expired');
    assert.equal((await f.call('/v1/status', { device: deviceB })).body.status, 'trial');
    assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM trials').get().n, 2);
    assert.equal(f.db.prepare('SELECT started_at FROM trials WHERE device_hash = ?').get(deviceA).started_at, start);
  } finally { f.close(); }
});

test('issued keys activate one computer atomically, can be released, reset and revoked', async () => {
  const f = fixture();
  try {
    assert.equal((await f.call('/v1/admin/issue')).status, 401);
    assert.equal((await f.call('/v1/admin/issue', {}, { auth: 'short' })).status, 401);
    const issued = await f.call('/v1/admin/issue', {}, { admin: true });
    assert.equal(issued.status, 200);
    const key = issued.body.key;
    assert.match(key, /^KB-(?:[A-F0-9]{8}-){4}[A-F0-9]{8}$/);
    assert.equal(normalizeKey(key.toLowerCase().replaceAll('-', ' ')), key);
    const row = f.db.prepare('SELECT * FROM licenses').get();
    assert.notEqual(row.key_hash, key);
    assert.match(row.key_hash, /^[a-f0-9]{64}$/);
    assert.ok(!JSON.stringify(row).includes(key), 'the database never stores the raw key');
    const [a, b] = await Promise.all([
      f.call('/v1/activate', { device: deviceA, key }), f.call('/v1/activate', { device: deviceB, key }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 403]);
    const winner = a.status === 200 ? deviceA : deviceB, other = winner === deviceA ? deviceB : deviceA;
    assert.equal((await f.call('/v1/activate', { device: winner, key })).body.status, 'licensed');
    assert.equal((await f.call('/v1/status', { device: winner, key })).body.status, 'licensed');
    assert.equal((await f.call('/v1/status', { device: other, key })).body.status, 'invalid_license');
    assert.equal((await f.call('/v1/deactivate', { device: other, key })).status, 403);
    assert.equal((await f.call('/v1/deactivate', { device: winner, key })).body.status, 'released');
    assert.equal((await f.call('/v1/activate', { device: other, key })).status, 200);
    assert.equal((await f.call('/v1/admin/reset', { key }, { admin: true })).status, 200);
    assert.equal((await f.call('/v1/activate', { device: winner, key })).status, 200);
    assert.equal((await f.call('/v1/admin/revoke', { key }, { admin: true })).status, 200);
    assert.equal((await f.call('/v1/status', { device: winner, key })).body.status, 'invalid_license');
    assert.equal((await f.call('/v1/activate', { device: other, key })).status, 403);
    assert.equal((await f.call('/v1/admin/reset', { key }, { admin: true })).status, 404);
  } finally { f.close(); }
});

test('input, authorization, method, rate limits, and service failures fail closed', async () => {
  const f = fixture();
  try {
    assert.deepEqual((await f.call('/health', {}, { method: 'GET' })).body, { status: 'ready', service: 'keybloom-license', api: 1 });
    assert.equal((await f.call('/v1/status', { device: 'a' })).status, 400);
    assert.equal((await f.call('/v1/status', { device: deviceA, key: 'anything' })).status, 400);
    assert.equal((await f.call('/v1/status', { device: deviceA, name: 'not collected' })).status, 400);
    assert.equal((await f.call('/v1/status', {}, { raw: '{' })).status, 400);
    assert.equal((await f.call('/v1/status', {}, { raw: JSON.stringify({ x: 'x'.repeat(3000) }) })).status, 400);
    assert.equal((await f.call('/v1/status?other=1', { device: deviceA })).status, 404);
    assert.equal((await f.call('/v1/status', {}, { method: 'GET' })).status, 404);
    assert.equal((await f.call('/v1/admin/issue', {}, { auth: 'x'.repeat(50) })).status, 401);
    assert.equal((await f.call('/v1/admin/issue', { unused: 1 }, { admin: true })).status, 400);
    f.rate(false);
    assert.equal((await f.call('/v1/status', { device: deviceA })).status, 429);
    assert.equal((await f.call('/health', {}, { method: 'GET' })).status, 429);
    f.rate(true);
    f.env.ADMIN_TOKEN = '';
    assert.equal((await f.call('/v1/status', { device: deviceA })).status, 503);
    assert.equal((await f.call('/health', {}, { method: 'GET' })).status, 503);
  } finally { f.close(); }
});
