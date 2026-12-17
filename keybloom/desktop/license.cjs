/* KeyBloom license client. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');
const https = require('node:https');
const net = require('node:net');
const { createHash, randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);
const MAX_RESPONSE = 8192;
const TRIAL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_TIMER_MS = 0x7fffffff;

function normalizeKey(value) {
  if (typeof value !== 'string' || value.length > 80) return null;
  const compact = value.replace(/[\s-]/g, '').toUpperCase();
  return /^KB[0-9A-F]{40}$/.test(compact) ? `KB-${compact.slice(2).match(/.{8}/g).join('-')}` : null;
}
function validateOrigin(value, { production = false } = {}) {
  if (typeof value !== 'string' || value !== value.trim() || !value) throw new Error('A public HTTPS license service origin is required.');
  let url;
  try { url = new URL(value); } catch { throw new Error('Invalid license service origin.'); }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') ||
      url.pathname !== '/' || url.search || url.hash || !host.includes('.') || host.endsWith('.') ||
      net.isIP(host.replace(/^\[|\]$/g, '')) || /(^|\.)(localhost|local|internal)$/.test(host)) {
    throw new Error('The license service must be a public HTTPS origin without a path.');
  }
  if (production && (/(^|\.)(example|invalid|test|localhost)$/.test(host) || /(^|\.)example\.(com|net|org)$/.test(host))) {
    throw new Error('A real deployed license service origin is required for release builds.');
  }
  return url.origin;
}
function deviceHashFromGuid(guid) {
  if (typeof guid !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(guid)) throw new Error('Windows machine ID unavailable.');
  return createHash('sha256').update('KeyBloom-license-device-v1\0').update(guid.toLowerCase()).digest('hex');
}
async function readWindowsDeviceId() {
  if (process.platform !== 'win32') throw new Error('Licensing requires Windows.');
  const root = process.env.SystemRoot || 'C:\\Windows';
  const command = path.win32.join(root, 'System32', 'reg.exe');
  const { stdout } = await execFileAsync(command, ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'], { windowsHide: true, timeout: 10000, maxBuffer: 16384 });
  const match = stdout.match(/^\s*MachineGuid\s+REG_SZ\s+([0-9a-f-]+)\s*$/im);
  if (!match) throw new Error('Windows machine ID unavailable.');
  return deviceHashFromGuid(match[1]);
}

function createKeyStore(safeStorage, userData) {
  const file = path.join(userData, 'keybloom-license.bin');
  let memory = null;
  const available = () => { try { return Boolean(safeStorage?.isEncryptionAvailable()); } catch { return false; } };
  return {
    async load() {
      if (memory) return memory;
      if (!available()) return null;
      try {
        const info = await fs.stat(file);
        if (!info.isFile() || info.size < 1 || info.size > 8192) return null;
        memory = normalizeKey(safeStorage.decryptString(await fs.readFile(file)));
        return memory;
      } catch { return null; }
    },
    async save(key) {
      memory = key;
      if (!available()) return false;
      const temp = `${file}.${randomUUID()}.tmp`;
      try {
        await fs.mkdir(userData, { recursive: true });
        await fs.writeFile(temp, safeStorage.encryptString(key), { flag: 'wx', mode: 0o600 });
        await fs.rename(temp, file);
        return true;
      } catch { return false; }
      finally { await fs.rm(temp, { force: true }).catch(() => {}); }
    },
    async clear() { memory = null; try { await fs.rm(file, { force: true }); return true; } catch { return false; } },
  };
}

function requestJson(origin, action, payload, { timeoutMs = 15000 } = {}) {
  if (!['status', 'activate', 'deactivate'].includes(action)) return Promise.reject(new Error('Invalid request.'));
  let target;
  try { target = new URL(`/v1/${action}`, validateOrigin(origin)); } catch (error) { return Promise.reject(error); }
  const body = JSON.stringify(payload);
  return new Promise((resolve, reject) => {
    let settled = false, timer;
    const finish = (error, value) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      if (error) reject(error); else resolve(value);
    };
    const req = https.request(target, { method: 'POST', headers: {
      'content-type': 'application/json', 'accept': 'application/json',
      'cache-control': 'no-store', 'content-length': Buffer.byteLength(body),
      'user-agent': 'KeyBloom-license/1',
    } }, (res) => {
      const chunks = []; let size = 0;
      res.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_RESPONSE) { res.destroy(); finish(new Error('License response too large.')); }
        else chunks.push(chunk);
      });
      res.on('error', () => finish(new Error('License service unavailable.')));
      res.on('end', () => {
        try {
          if (!/^application\/json(?:\s*;|\s*$)/i.test(res.headers['content-type'] || '')) throw new Error('Invalid response.');
          const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid response.');
          if (res.statusCode === 200) return finish(null, data);
          if (res.statusCode === 403 && data.error === 'invalid_or_in_use') return finish(null, { error: 'invalid_or_in_use' });
          if (res.statusCode === 429) return finish(null, { error: 'rate_limited' });
          throw new Error('License service unavailable.');
        } catch { finish(new Error('License service unavailable.')); }
      });
    });
    timer = setTimeout(() => req.destroy(new Error('License request timed out.')), timeoutMs);
    req.on('error', () => finish(new Error('License service unavailable.')));
    req.end(body);
  });
}

class LicenseController {
  constructor({ origin, getDeviceId = readWindowsDeviceId, transport = requestJson, store, notify = () => {}, monotonic = () => performance.now(), setTimer = setTimeout, clearTimer = clearTimeout }) {
    this.origin = origin ? validateOrigin(origin) : null;
    this.getDeviceId = getDeviceId; this.transport = transport; this.store = store; this.notify = notify;
    this.monotonic = monotonic; this.setTimer = setTimer; this.clearTimer = clearTimer;
    this.trialDeadline = null; this.trialTimer = null;
    this.key = null; this.deviceId = null; this.pending = null;
    this.state = { phase: this.origin ? 'checking' : 'unconfigured', allowed: false, busy: false, trialExpiresAt: null, registered: false, persistent: false, notice: null };
  }
  snapshot() { return { ...this.state }; }
  update(patch) { Object.assign(this.state, patch); this.notify(this.snapshot()); }
  clearTrialDeadline() {
    if (this.trialTimer) this.clearTimer(this.trialTimer);
    this.trialTimer = null; this.trialDeadline = null;
  }
  scheduleTrialExpiry() {
    if (this.trialDeadline === null) return;
    const remaining = this.trialDeadline - this.monotonic();
    if (remaining <= 0) {
      this.clearTrialDeadline();
      this.update({ phase: 'trial_expired', allowed: false, notice: null });
      return;
    }
    // setTimeout cannot handle more than about 24 days in a single call.
    this.trialTimer = this.setTimer(() => { this.trialTimer = null; this.scheduleTrialExpiry(); }, Math.min(MAX_TIMER_MS, Math.ceil(remaining)));
    this.trialTimer?.unref?.();
  }
  allowPractice() {
    if (this.state.phase === 'trial' && this.trialDeadline !== null && this.monotonic() >= this.trialDeadline) this.scheduleTrialExpiry();
    return this.state.allowed;
  }
  async device() {
    if (!this.deviceId) {
      const id = await this.getDeviceId();
      if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) throw new Error('Invalid device.');
      this.deviceId = id;
    }
    return this.deviceId;
  }
  async init() {
    if (!this.origin) return this.snapshot();
    try { this.key = normalizeKey(await this.store.load()); }
    catch { this.key = null; }
    if (this.key) this.update({ registered: true, persistent: true });
    return this.check();
  }
  async perform(work) {
    if (!this.origin) return this.snapshot();
    if (this.pending) return this.pending;
    this.update({ busy: true, notice: null });
    this.pending = (async () => {
      try { await work(); }
      catch {
        // Startup must fail closed, but an optional action failing after a
        // successful opening check must not interrupt an already authorized
        // session. The next application launch still requires the service.
        if (this.allowPractice()) this.update({ notice: 'offline' });
        else { this.clearTrialDeadline(); this.update({ phase: 'offline', allowed: false, trialExpiresAt: null, notice: 'offline' }); }
      }
      finally { this.update({ busy: false }); }
      return this.snapshot();
    })();
    try { return await this.pending; } finally { this.pending = null; }
  }
  async fetchStatus() {
    let device;
    try { device = await this.device(); }
    catch { this.update({ phase: 'device_error', allowed: false, trialExpiresAt: null, notice: 'device_error' }); return; }
    const result = await this.transport(this.origin, 'status', { device, ...(this.key ? { key: this.key } : {}) });
    if (result.error === 'rate_limited') {
      if (this.allowPractice()) this.update({ notice: 'rate_limited' });
      else { this.clearTrialDeadline(); this.update({ phase: 'offline', allowed: false, notice: 'rate_limited' }); }
      return;
    }
    if (this.key && result.status === 'licensed') {
      this.clearTrialDeadline(); this.update({ phase: 'licensed', allowed: true, trialExpiresAt: null, registered: true });
    } else if (this.key && result.status === 'invalid_license') {
      this.clearTrialDeadline(); this.update({ phase: 'invalid_license', allowed: false, trialExpiresAt: null, registered: true, notice: 'invalid_or_in_use' });
    } else if (!this.key && ['trial', 'trial_expired'].includes(result.status) && typeof result.trial_expires_at === 'string' && typeof result.server_time === 'string') {
      const expires = Date.parse(result.trial_expires_at), serverTime = Date.parse(result.server_time);
      const remaining = expires - serverTime;
      if (!Number.isFinite(remaining) || (result.status === 'trial' && (remaining <= 0 || remaining > TRIAL_MS)) || (result.status === 'trial_expired' && remaining > 0)) throw new Error('Invalid trial dates.');
      this.clearTrialDeadline();
      if (result.status === 'trial') this.trialDeadline = this.monotonic() + remaining;
      this.update({ phase: result.status, allowed: result.status === 'trial', trialExpiresAt: result.trial_expires_at, registered: false, persistent: false });
      if (result.status === 'trial') this.scheduleTrialExpiry();
    } else throw new Error('Invalid license response.');
  }
  check() { return this.perform(() => this.fetchStatus()); }
  activate(input) {
    const key = normalizeKey(input);
    if (!key) { this.update({ notice: 'invalid_format' }); return Promise.resolve(this.snapshot()); }
    if (this.key && this.state.phase === 'licensed') { this.update({ notice: 'release_first' }); return Promise.resolve(this.snapshot()); }
    return this.perform(async () => {
      let device;
      try { device = await this.device(); }
      catch { this.update({ phase: 'device_error', allowed: false, notice: 'device_error' }); return; }
      const result = await this.transport(this.origin, 'activate', { device, key });
      if (result.error === 'invalid_or_in_use') { this.update({ notice: 'invalid_or_in_use' }); return; }
      if (result.error === 'rate_limited') { this.update({ notice: 'rate_limited' }); return; }
      if (result.status !== 'licensed') throw new Error('Invalid license response.');
      this.clearTrialDeadline();
      this.key = key;
      let persistent = false;
      try { persistent = await this.store.save(key); } catch { /* usable for this session */ }
      this.update({ phase: 'licensed', allowed: true, registered: true, persistent: Boolean(persistent), trialExpiresAt: null, notice: persistent ? 'activated' : 'session_only' });
    });
  }
  release() {
    if (!this.key) return Promise.resolve(this.snapshot());
    return this.perform(async () => {
      let device;
      try { device = await this.device(); }
      catch { this.update({ phase: 'device_error', allowed: false, notice: 'device_error' }); return; }
      const result = await this.transport(this.origin, 'deactivate', { device, key: this.key });
      if (result.error === 'invalid_or_in_use') { this.update({ phase: 'invalid_license', allowed: false, notice: 'invalid_or_in_use' }); return; }
      if (result.error === 'rate_limited') { this.update({ notice: 'rate_limited' }); return; }
      if (result.status !== 'released') throw new Error('Invalid license response.');
      this.key = null;
      const cleared = await this.store.clear().catch(() => false);
      // The server has already freed the key. Do not retain the previous
      // licensed state if the subsequent trial check loses its connection.
      this.update({ phase: 'checking', allowed: false, registered: false, persistent: false, trialExpiresAt: null });
      try { await this.fetchStatus(); }
      catch {
        this.clearTrialDeadline();
        this.update({ phase: 'offline', allowed: false, notice: cleared ? 'released_offline' : 'clear_failed' });
        return;
      }
      this.update({ notice: cleared ? 'released' : 'clear_failed' });
    });
  }
  useTrial() {
    if (this.state.phase !== 'invalid_license') return Promise.resolve(this.snapshot());
    return this.perform(async () => {
      this.key = null;
      const cleared = await this.store.clear().catch(() => false);
      this.update({ phase: 'checking', allowed: false, registered: false, persistent: false, trialExpiresAt: null });
      await this.fetchStatus();
      if (!cleared) this.update({ notice: 'clear_failed' });
    });
  }
}
module.exports = { LicenseController, normalizeKey, validateOrigin, deviceHashFromGuid, readWindowsDeviceId, createKeyStore, requestJson };
