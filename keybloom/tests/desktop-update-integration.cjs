/* Installed KeyBloom updater integration. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { _electron: electron } = require('playwright');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function eventually(check, label, timeout = 180000) {
  const until = Date.now() + timeout; let lastError;
  while (Date.now() < until) {
    try { const value = await check(); if (value) return value; } catch (error) { lastError = error; }
    await wait(1000);
  }
  throw new Error(`Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`);
}
function restartedProcess(exe, oldPid) {
  const command = [
    '$want = (Resolve-Path $env:KEYBLOOM_EXE).Path',
    'Get-CimInstance Win32_Process -Filter "Name=\'KeyBloom.exe\'" |',
    '  Where-Object { $_.ExecutablePath -eq $want -and $_.ProcessId -ne [int]$env:KEYBLOOM_OLD_PID -and $_.CommandLine -notmatch "--type=" } |',
    '  Select-Object -First 1 -ExpandProperty ProcessId',
  ].join('\n');
  const output = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    encoding: 'utf8', timeout: 15000, windowsHide: true, env: { ...process.env, KEYBLOOM_EXE: exe, KEYBLOOM_OLD_PID: String(oldPid) },
  }).trim();
  const pid = Number(output); return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
}
function stopProcessTree(pid) {
  if (!pid) return;
  try { execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', timeout: 15000, windowsHide: true }); } catch { /* already exited */ }
}
async function testTrial(desktop) {
  await desktop.evaluate(async () => {
    const license = globalThis.__keybloomTestLicense;
    if (!license) throw new Error('Test license controller is unavailable.');
    license.origin = 'https://keybloom-ci.example.workers.dev'; license.getDeviceId = async () => 'a'.repeat(64);
    license.transport = async () => {
      const now = Date.now(); return { status: 'trial', server_time: new Date(now).toISOString(), trial_expires_at: new Date(now + 29 * 86400000).toISOString() };
    };
    await license.init();
  });
}
(async () => {
  const exe = process.env.KEYBLOOM_EXE, feed = process.env.KEYBLOOM_UPDATE_FEED, installer = process.env.KEYBLOOM_UPDATE_SETUP;
  if (process.platform !== 'win32' || !exe || !feed || !installer) throw new Error('The installed app, local feed, and installer are required on Windows.');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'keybloom-update-test-'));
  const profile = path.join(temp, 'profile');
  let desktop, restartedPid, phase = 'launch';
  try {
    desktop = await electron.launch({ executablePath: exe, env: { ...process.env, KEYBLOOM_TEST_DATA_DIR: profile }, timeout: 120000 });
    const oldPid = desktop.process()?.pid;
    if (!oldPid) throw new Error('Could not determine the app process.');
    const page = await desktop.firstWindow({ timeout: 120000 });
    page.setDefaultTimeout(30000);
    const errors = []; page.on('pageerror', (error) => errors.push(error.message));
    await testTrial(desktop);
    await page.getByRole('heading', { name: 'Good to see you.' }).waitFor();
    // Real packaged controller, updater, checksum verifier, IPC, NSIS and
    // restart; only HTTPS is replaced with local fixture responses.
    await desktop.evaluate(({ session }, fixture) => {
      const controller = globalThis.__keybloomTestUpdates;
      if (!controller?.state.supported) throw new Error('Installer did not enable updates.');
      const updater = controller.updater;
      controller.state.currentVersion = '0.0.0';
      updater.currentVersion = new updater.currentVersion.constructor('0.0.0');
      globalThis.__keybloomCorrupt = true; globalThis.__keybloomRequests = [];
      const files = process.getBuiltinModule('fs').promises;
      session.fromPartition('electron-updater').protocol.handle('https', async (request) => {
        const url = new URL(request.url); globalThis.__keybloomRequests.push(url.pathname);
        const prefix = '/lifeemotorola/presence-guard/releases/download/creator-downloads/';
        if (url.hostname !== 'github.com' || !url.pathname.startsWith(prefix)) return new Response('', { status: 404 });
        const name = url.pathname.slice(prefix.length);
        if (name === 'keybloom.yml') return new Response(await files.readFile(fixture.feed), { headers: { 'content-type': 'application/yaml' } });
        if (name === fixture.name) {
          const bytes = await files.readFile(fixture.installer);
          if (globalThis.__keybloomCorrupt) bytes[0] ^= 1;
          return new Response(bytes, { headers: { 'content-type': 'application/octet-stream', 'content-length': String(bytes.length) } });
        }
        return new Response('', { status: 404 }); // force full download instead of differential blockmaps
      });
    }, { feed, installer, name: path.basename(installer) });
    phase = 'check and reject corrupted download';
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    assert.equal(await page.locator('#update-auto').isChecked(), true);
    await page.getByRole('button', { name: 'Check now' }).click();
    await page.getByRole('button', { name: 'Download update' }).waitFor({ timeout: 60000 });
    let requests = await desktop.evaluate(() => globalThis.__keybloomRequests);
    assert.ok(!requests.some((url) => url.endsWith(`/${path.basename(installer)}`)), 'checking must not download the installer');
    await page.getByRole('button', { name: 'Download update' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    requests = await desktop.evaluate(() => globalThis.__keybloomRequests);
    assert.ok(!requests.some((url) => url.endsWith(`/${path.basename(installer)}`)), 'canceling must not download');
    await page.getByRole('button', { name: 'Download update' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Download', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#updates-status')?.textContent.includes('Could not'), null, { timeout: 180000 });
    assert.equal(await page.getByRole('button', { name: 'Restart & install' }).count(), 0, 'corrupted downloads cannot be installed');

    phase = 'download verified installer';
    await desktop.evaluate(() => { globalThis.__keybloomCorrupt = false; });
    await page.getByRole('button', { name: 'Check now' }).click();
    await page.getByRole('button', { name: 'Download update' }).waitFor({ timeout: 60000 });
    await page.getByRole('button', { name: 'Download update' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Download', exact: true }).click();
    await page.getByRole('button', { name: 'Restart & install' }).waitFor({ timeout: 180000 });
    requests = await desktop.evaluate(() => globalThis.__keybloomRequests);
    assert.ok(requests.some((url) => url.endsWith('/keybloom.yml')));
    assert.ok(requests.filter((url) => url.endsWith(`/${path.basename(installer)}`)).length >= 2);

    phase = 'save practice and restart';
    await page.getByRole('button', { name: 'Lessons', exact: true }).click();
    await page.getByRole('button', { name: 'Start: Find your anchors' }).click();
    const target = (await page.locator('#target-accessible').textContent()).replace('Practice text: ', '');
    await page.locator('#typing-input').fill(target);
    await page.getByRole('heading', { name: 'A little better, already.' }).waitFor();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: 'Restart & install' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    assert.equal(await page.getByRole('button', { name: 'Restart & install' }).isVisible(), true);
    await page.getByRole('button', { name: 'Restart & install' }).click();
    const closed = desktop.waitForEvent('close', { timeout: 180000 });
    await page.getByRole('dialog').getByRole('button', { name: 'Restart & install' }).click();
    await closed; desktop = null;
    restartedPid = await eventually(() => restartedProcess(exe, oldPid), 'the installed app to restart');
    await wait(2000); stopProcessTree(restartedPid); restartedPid = null;

    phase = 'verify progress after restart';
    desktop = await electron.launch({ executablePath: exe, env: { ...process.env, KEYBLOOM_TEST_DATA_DIR: profile }, timeout: 120000 });
    const reopened = await desktop.firstWindow({ timeout: 120000 });
    await testTrial(desktop);
    await reopened.getByRole('heading', { name: 'Good to see you.' }).waitFor();
    const progress = await reopened.evaluate(() => JSON.parse(localStorage.getItem('keybloom.progress.v1')));
    assert.ok(progress.completedLessons.includes('home-fj'), 'practice progress survives the real installer update');
    assert.deepEqual(errors, []);
    await desktop.close(); desktop = null;
    console.log('Installed updater: explicit approval, checksum rejection, full download, NSIS launch, restart and saved progress passed.');
  } catch (error) { console.error(`During ${phase}:`, error.stack || error); throw error; }
  finally {
    if (desktop) await desktop.close().catch(() => {}); stopProcessTree(restartedPid);
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  }
})().catch(() => { process.exitCode = 1; });
