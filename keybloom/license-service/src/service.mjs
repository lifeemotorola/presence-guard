/* KeyBloom online licensing service. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
const TRIAL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_BODY = 2048;
const DEVICE = /^[a-f0-9]{64}$/;
const encoder = new TextEncoder();

function response(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: {
    'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
    'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY',
  } });
}
function normalizeKey(value) {
  if (typeof value !== 'string' || value.length > 80) return null;
  const compact = value.replace(/[\s-]/g, '').toUpperCase();
  if (!/^KB[0-9A-F]{40}$/.test(compact)) return null;
  return `KB-${compact.slice(2).match(/.{8}/g).join('-')}`;
}
async function hash(value) {
  const bytes = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return [...new Uint8Array(bytes)].map((part) => part.toString(16).padStart(2, '0')).join('');
}
function makeKey(randomBytes = (bytes) => crypto.getRandomValues(bytes)) {
  const bytes = randomBytes(new Uint8Array(20));
  const hex = [...bytes].map((part) => part.toString(16).padStart(2, '0')).join('').toUpperCase();
  return `KB-${hex.match(/.{8}/g).join('-')}`;
}
async function authorized(request, expected) {
  if (typeof expected !== 'string' || expected.length < 32 || expected.length > 256) return false;
  const header = request.headers.get('authorization') || '';
  if (!header.startsWith('Bearer ') || header.length > 263) return false;
  const candidate = header.slice(7);
  if (candidate.length < 32 || candidate.length > 256) return false;
  // HMAC verification uses the runtime's constant-time authentication check.
  const algorithm = { name: 'HMAC', hash: 'SHA-256' };
  const expectedKey = await crypto.subtle.importKey('raw', encoder.encode(expected), algorithm, false, ['sign']);
  const candidateKey = await crypto.subtle.importKey('raw', encoder.encode(candidate), algorithm, false, ['verify']);
  const challenge = encoder.encode('keybloom-license-administration-v1');
  const signature = await crypto.subtle.sign('HMAC', expectedKey, challenge);
  return crypto.subtle.verify('HMAC', candidateKey, signature, challenge);
}
async function readJson(request) {
  if (!/^application\/json(?:\s*;|\s*$)/i.test(request.headers.get('content-type') || '')) throw new Error('content type');
  const length = request.headers.get('content-length');
  if (length && (!/^\d+$/.test(length) || Number(length) > MAX_BODY)) throw new Error('body size');
  if (!request.body) throw new Error('missing body');
  const reader = request.body.getReader(), chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY) { await reader.cancel(); throw new Error('body size'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const part of chunks) { bytes.set(part, offset); offset += part.byteLength; }
  const result = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('not an object');
  return result;
}
function onlyKeys(value, names) { return Object.keys(value).every((key) => names.includes(key)); }

export async function handle(request, env, options = {}) {
  const url = new URL(request.url), now = options.now ? options.now() : Date.now();
  if (!env?.DB || !env?.RATE_LIMITER || typeof env.ADMIN_TOKEN !== 'string' || env.ADMIN_TOKEN.length < 32 || env.ADMIN_TOKEN.length > 256) {
    return response({ error: 'service_unavailable' }, 503);
  }
  try {
    // Cloudflare supplies this header. Rate limits are approximate and local to
    // each Cloudflare location; production should also configure WAF rules.
    const ip = (request.headers.get('cf-connecting-ip') || 'unknown').slice(0, 100);
    const limit = await env.RATE_LIMITER.limit({ key: `client:${ip}` });
    if (!limit.success) return response({ error: 'rate_limited' }, 429);
    if (url.pathname === '/health' && request.method === 'GET' && !url.search) {
      await env.DB.prepare('SELECT key_hash FROM licenses LIMIT 1').first();
      await env.DB.prepare('SELECT device_hash FROM trials LIMIT 1').first();
      return response({ status: 'ready', service: 'keybloom-license', api: 1 });
    }
    if (request.method !== 'POST' || url.search || ![
      '/v1/status', '/v1/activate', '/v1/deactivate', '/v1/admin/issue', '/v1/admin/revoke', '/v1/admin/reset',
    ].includes(url.pathname)) return response({ error: 'not_found' }, 404);
    const admin = url.pathname.startsWith('/v1/admin/');
    if (admin && !await authorized(request, env.ADMIN_TOKEN)) return response({ error: 'unauthorized' }, 401);
    let input;
    try { input = await readJson(request); } catch { return response({ error: 'invalid_request' }, 400); }

    if (url.pathname === '/v1/admin/issue') {
      if (!onlyKeys(input, [])) return response({ error: 'invalid_request' }, 400);
      for (let attempt = 0; attempt < 3; attempt++) {
        const key = makeKey(options.randomBytes);
        const result = await env.DB.prepare('INSERT OR IGNORE INTO licenses (key_hash, issued_at, revoked, device_hash) VALUES (?, ?, 0, NULL)').bind(await hash(key), now).run();
        if (result.meta.changes === 1) return response({ key }); // shown only once; never stored in plaintext
      }
      return response({ error: 'service_unavailable' }, 503);
    }
    if (admin) {
      if (!onlyKeys(input, ['key'])) return response({ error: 'invalid_request' }, 400);
      const key = normalizeKey(input.key);
      if (!key) return response({ error: 'invalid_request' }, 400);
      const query = url.pathname === '/v1/admin/revoke'
        ? 'UPDATE licenses SET revoked = 1 WHERE key_hash = ?'
        : 'UPDATE licenses SET device_hash = NULL WHERE key_hash = ? AND revoked = 0';
      const result = await env.DB.prepare(query).bind(await hash(key)).run();
      return result.meta.changes === 1 ? response({ status: 'ok' }) : response({ error: 'not_found' }, 404);
    }

    if (!onlyKeys(input, ['device', 'key']) || typeof input.device !== 'string' || !DEVICE.test(input.device)) return response({ error: 'invalid_request' }, 400);
    const hasKey = input.key !== undefined && input.key !== null && input.key !== '';
    const key = hasKey ? normalizeKey(input.key) : null;
    if (hasKey && !key) return response({ error: 'invalid_request' }, 400);
    if (url.pathname === '/v1/status') {
      if (key) {
        const row = await env.DB.prepare('SELECT revoked, device_hash FROM licenses WHERE key_hash = ?').bind(await hash(key)).first();
        return response({ status: row && !row.revoked && row.device_hash === input.device ? 'licensed' : 'invalid_license' });
      }
      await env.DB.prepare('INSERT OR IGNORE INTO trials (device_hash, started_at) VALUES (?, ?)').bind(input.device, now).run();
      const row = await env.DB.prepare('SELECT started_at FROM trials WHERE device_hash = ?').bind(input.device).first();
      if (!row || !Number.isSafeInteger(row.started_at)) return response({ error: 'service_unavailable' }, 503);
      const expires = row.started_at + TRIAL_MS;
      return response({ status: now < expires ? 'trial' : 'trial_expired', trial_expires_at: new Date(expires).toISOString(), server_time: new Date(now).toISOString() });
    }
    if (!key) return response({ error: 'invalid_request' }, 400);
    if (url.pathname === '/v1/activate') {
      // One SQL statement binds the key only if it is free or already belongs
      // to this computer, even when two activations happen concurrently.
      const result = await env.DB.prepare('UPDATE licenses SET device_hash = ? WHERE key_hash = ? AND revoked = 0 AND (device_hash IS NULL OR device_hash = ?)')
        .bind(input.device, await hash(key), input.device).run();
      return result.meta.changes === 1 ? response({ status: 'licensed' }) : response({ error: 'invalid_or_in_use' }, 403);
    }
    const result = await env.DB.prepare('UPDATE licenses SET device_hash = NULL WHERE key_hash = ? AND device_hash = ? AND revoked = 0')
      .bind(await hash(key), input.device).run();
    return result.meta.changes === 1 ? response({ status: 'released' }) : response({ error: 'invalid_or_in_use' }, 403);
  } catch {
    // Do not log request bodies, license keys, tokens, or machine identifiers.
    return response({ error: 'service_unavailable' }, 503);
  }
}
export { normalizeKey, makeKey, TRIAL_MS };
