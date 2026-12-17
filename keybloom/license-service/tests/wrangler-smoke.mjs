/* Exercise the actual local Workers runtime and D1 binding. GPL-2.0-or-later. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import assert from 'node:assert/strict';
import { createCloudflareConfig } from '../scripts/cloudflare-deploy.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const temporary = await mkdtemp(join(tmpdir(), 'keybloom-worker-test-'));
const config = join(temporary, 'wrangler.json'), persist = join(temporary, 'state');
const cli = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const token = 'temporary-worker-test-token-12345678901234567890';
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };
let child;
try {
  const generated = createCloudflareConfig({ KEYBLOOM_D1_DATABASE_ID: '2f91ab9c-b7af-4904-9f18-a86e7eb30be7' });
  generated.name = 'keybloom-license-test';
  await writeFile(config, JSON.stringify(generated));
  await writeFile(join(temporary, '.dev.vars'), `ADMIN_TOKEN=${token}\n`);
  const migration = [cli, 'd1', 'migrations', 'apply', 'DB', '--local', '--config', config, '--persist-to', persist];
  execFileSync(process.execPath, migration, { cwd: root, env, stdio: 'pipe', timeout: 60000 });
  // A later deploy must preserve the existing database and skip applied migrations.
  const existingDevice = 'c'.repeat(64), existingStart = Date.now() - 1000;
  execFileSync(process.execPath, [cli, 'd1', 'execute', 'DB', '--local', '--config', config, '--persist-to', persist,
    '--command', `INSERT INTO trials (device_hash, started_at) VALUES ('${existingDevice}', ${existingStart})`],
  { cwd: root, env, stdio: 'pipe', timeout: 60000 });
  execFileSync(process.execPath, migration, { cwd: root, env, stdio: 'pipe', timeout: 60000 });
  const probe = createServer();
  await new Promise((resolvePort) => probe.listen(0, '127.0.0.1', resolvePort));
  const port = probe.address().port;
  await new Promise((resolveClose) => probe.close(resolveClose));
  child = spawn(process.execPath, [cli, 'dev', '--local', '--config', config, '--persist-to', persist, '--ip', '127.0.0.1', '--port', String(port)], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((ready, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error(`Worker did not start: ${output.slice(-2000)}`)), 60000);
    const onData = (chunk) => { output = (output + chunk).slice(-8000); if (/Ready on http/.test(output)) { clearTimeout(timer); ready(); } };
    child.stdout.on('data', onData); child.stderr.on('data', onData);
    child.once('error', (error) => { clearTimeout(timer); reject(error); });
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`Worker exited ${code}: ${output.slice(-2000)}`)); });
  });
  const base = `http://127.0.0.1:${port}`;
  const call = async (path, body, admin = false) => {
    const response = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(admin ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    return { code: response.status, data: await response.json() };
  };
  assert.equal((await (await fetch(`${base}/health`)).json()).service, 'keybloom-license');
  const retained = await call('/v1/status', { device: existingDevice });
  assert.equal(retained.data.trial_expires_at, new Date(existingStart + 30 * 86400000).toISOString());
  const a = 'a'.repeat(64), b = 'b'.repeat(64);
  const trial = await call('/v1/status', { device: a });
  assert.equal(trial.data.status, 'trial');
  assert.equal(Date.parse(trial.data.trial_expires_at) - Date.parse(trial.data.server_time), 30 * 86400000);
  const issued = await call('/v1/admin/issue', {}, true), key = issued.data.key;
  assert.equal(issued.code, 200);
  assert.equal((await call('/v1/activate', { device: a, key })).data.status, 'licensed');
  assert.equal((await call('/v1/activate', { device: b, key })).code, 403);
  assert.equal((await call('/v1/deactivate', { device: a, key })).data.status, 'released');
  assert.equal((await call('/v1/activate', { device: b, key })).data.status, 'licensed');
  console.log('Local Cloudflare Worker and D1: health, trial, issuance, one-computer binding and transfer passed.');
} finally {
  if (child && child.exitCode === null) {
    const exited = new Promise((resolveExit) => child.once('exit', resolveExit));
    child.kill('SIGTERM');
    await Promise.race([exited, new Promise((resolveWait) => { const timer = setTimeout(resolveWait, 5000); timer.unref(); })]);
    if (child.exitCode === null) child.kill('SIGKILL');
  }
  await rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
