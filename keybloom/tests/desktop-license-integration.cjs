/* Packaged Windows license integration, with a local Worker/D1 fixture. GPL-2.0-or-later. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { pathToFileURL } = require('node:url');
const { DatabaseSync } = require('node:sqlite');
const { _electron: electron } = require('playwright');

(async () => {
  if (process.platform !== 'win32') throw new Error('This packaged integration test requires Windows.');
  const exe = path.resolve(process.env.KEYBLOOM_EXE || path.join(__dirname, '..', 'out', 'KeyBloom-win32-x64', 'KeyBloom.exe'));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'keybloom-license-test-'));
  const { handle } = await import(pathToFileURL(path.join(__dirname, '..', 'license-service', 'src', 'service.mjs')).href);
  const db = new DatabaseSync(':memory:');
  db.exec(await fs.readFile(path.join(__dirname, '..', 'license-service', 'migrations', '0001_license.sql'), 'utf8'));
  const env = { ADMIN_TOKEN: 'temporary-test-admin-token-12345678901234567890', RATE_LIMITER: { limit: async () => ({ success: true }) }, DB: { prepare(sql) {
    let params = [];
    return { bind(...values) { params = values; return this; },
      async run() { return { meta: { changes: Number(db.prepare(sql).run(...params).changes) } }; },
      async first() { return db.prepare(sql).get(...params) || null; },
    };
  } } };
  const invoke = async (route, body, admin = false) => {
    const request = new Request(`https://keybloom-test.example${route}`, { method: 'POST', headers: {
      'content-type': 'application/json', ...(admin ? { authorization: `Bearer ${env.ADMIN_TOKEN}` } : {}),
    }, body: JSON.stringify(body) });
    const res = await handle(request, env); return { code: res.status, data: await res.json() };
  };
  // This loopback server is used only by the debugger-injected main-process
  // test transport; the renderer and released application never access it.
  const server = http.createServer(async (req, res) => {
    try {
      const chunks = []; for await (const part of req) chunks.push(part);
      const request = new Request(`https://keybloom-test.example${req.url}`, { method: req.method, headers: { 'content-type': 'application/json' }, body: Buffer.concat(chunks) });
      const response = await handle(request, env);
      res.writeHead(response.status, { 'content-type': 'application/json' }); res.end(await response.text());
    } catch { res.writeHead(500); res.end(); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const endpoint = `http://127.0.0.1:${server.address().port}`;
  let desktop;
  async function start(offline = false) {
    desktop = await electron.launch({ executablePath: exe, env: { ...process.env, KEYBLOOM_TEST_DATA_DIR: dir }, timeout: 120000 });
    const page = await desktop.firstWindow({ timeout: 120000 });
    await page.waitForLoadState('domcontentloaded');
    await desktop.evaluate(async (_electron, fixture) => {
      const license = globalThis.__keybloomTestLicense;
      if (!license) throw new Error('License controller unavailable.');
      license.origin = 'https://keybloom-ci.example.workers.dev';
      license.getDeviceId = async () => 'a'.repeat(64);
      globalThis.__keybloomOffline = fixture.offline;
      license.transport = async (_origin, action, body) => {
        if (globalThis.__keybloomOffline) throw new Error('simulated offline');
        const response = await fetch(`${fixture.endpoint}/v1/${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
        return response.json();
      };
      await license.init();
    }, { endpoint, offline });
    return page;
  }
  try {
    const issued = await invoke('/v1/admin/issue', {}, true);
    assert.equal(issued.code, 200);
    const key = issued.data.key;
    let page = await start(true);
    await page.getByRole('heading', { name: 'Let’s reconnect.' }).waitFor();
    await desktop.evaluate(() => { globalThis.__keybloomOffline = false; });
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.getByRole('heading', { name: 'Good to see you.' }).waitFor();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    assert.match(await page.locator('#license-settings').innerText(), /Full-feature trial/);
    await page.locator('#license-settings-key').fill(key);
    await page.getByRole('button', { name: 'Activate key' }).click();
    await page.getByText('Licensed on this computer', { exact: false }).first().waitFor();
    const encrypted = await fs.readFile(path.join(dir, 'keybloom-license.bin'));
    assert.ok(!encrypted.includes(Buffer.from(key)), 'the persisted license key must be encrypted');
    assert.equal((await invoke('/v1/activate', { key, device: 'b'.repeat(64) })).code, 403, 'a second computer cannot take the key');
    await page.getByRole('button', { name: 'Release license', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Release license' }).click();
    await page.locator('#license-settings-key').waitFor();
    assert.equal((await invoke('/v1/activate', { key, device: 'b'.repeat(64) })).code, 200, 'a released key transfers to another computer');
    assert.equal((await invoke('/v1/deactivate', { key, device: 'b'.repeat(64) })).code, 200);
    await page.locator('#license-settings-key').fill(key);
    await page.getByRole('button', { name: 'Activate key' }).click();
    await page.getByRole('button', { name: 'Release license', exact: true }).waitFor();
    await desktop.close(); desktop = null;
    page = await start(true);
    await page.getByRole('heading', { name: 'Let’s reconnect.' }).waitFor();
    await desktop.evaluate(() => { globalThis.__keybloomOffline = false; });
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.getByRole('heading', { name: 'Good to see you.' }).waitFor();
    assert.match(await page.locator('#license-summary').textContent(), /Licensed/);
    await desktop.evaluate(async () => { globalThis.__keybloomOffline = true; await globalThis.__keybloomTestLicense.check(); });
    assert.equal(await page.getByRole('heading', { name: 'Good to see you.' }).isVisible(), true, 'losing connectivity later does not end the validated session');
    console.log('Packaged licensing: offline gate, Worker trial, activation, encrypted storage, one-computer limit, transfer and restart validation passed.');
  } finally {
    if (desktop) await desktop.close().catch(() => {});
    await new Promise((resolve) => server.close(resolve)); db.close();
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 500 });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
