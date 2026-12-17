/* Operator-only license administration. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
import { normalizeKey } from './service.mjs';

const action = process.argv[2];
const origin = process.env.KEYBLOOM_LICENSE_ORIGIN || '';
const token = process.env.KEYBLOOM_ADMIN_TOKEN || '';
if (!['issue', 'revoke', 'reset'].includes(action) || process.argv.length !== 3) {
  console.error('Usage: node src/manage.mjs issue|revoke|reset'); process.exit(2);
}
let url;
try {
  url = new URL(origin);
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') || url.pathname !== '/' || url.search || url.hash || !url.hostname.includes('.')) throw new Error();
} catch { console.error('Set KEYBLOOM_LICENSE_ORIGIN to the deployed HTTPS origin.'); process.exit(2); }
if (token.length < 32 || token.length > 256) { console.error('Set KEYBLOOM_ADMIN_TOKEN to the Worker secret.'); process.exit(2); }
const key = action === 'issue' ? null : normalizeKey(process.env.KEYBLOOM_LICENSE_KEY);
if (action !== 'issue' && !key) { console.error('Set KEYBLOOM_LICENSE_KEY for revoke or reset.'); process.exit(2); }
try {
  const res = await fetch(new URL(`/v1/admin/${action}`, url), {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(key ? { key } : {}),
  });
  if (!res.ok || !res.body || !/^application\/json(?:\s*;|\s*$)/i.test(res.headers.get('content-type') || '')) throw new Error(`HTTP ${res.status}`);
  let text = '';
  for await (const part of res.body) {
    text += new TextDecoder().decode(part, { stream: true });
    if (text.length > 4096) throw new Error('Oversized response');
  }
  const data = JSON.parse(text);
  if (action === 'issue' && normalizeKey(data.key)) {
    console.log(`New key (save securely; it cannot be retrieved from the database):\n${data.key}`);
  } else if (action !== 'issue' && data.status === 'ok') console.log(action === 'reset' ? 'Device binding reset.' : 'License revoked.');
  else throw new Error('Unexpected response');
} catch (error) {
  // Never print the token, key, headers, or request body on failures.
  console.error(`License administration failed: ${/^HTTP \d+$/.test(error.message) ? error.message : 'service unavailable or invalid response'}.`);
  process.exitCode = 1;
}
