/* Installed updater integration test. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { _electron: electron } = require('playwright-core');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function eventually(check, label, timeout = 120000) {
  const until = Date.now() + timeout;
  let lastError;
  while (Date.now() < until) {
    try { const result = await check(); if (result) return result; } catch (error) { lastError = error; }
    await wait(1000);
  }
  throw new Error(`Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`);
}

function restartedProcess(exe, oldPid) {
  const command = [
    "$want = (Resolve-Path $env:FORMA_EXE).Path",
    "Get-CimInstance Win32_Process -Filter \"Name='FormaStudio.exe'\" |",
    "  Where-Object { $_.ExecutablePath -eq $want -and $_.ProcessId -ne [int]$env:FORMA_OLD_PID -and $_.CommandLine -notmatch '--type=' } |",
    '  Select-Object -First 1 -ExpandProperty ProcessId',
  ].join('\n');
  const output = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    encoding: 'utf8', timeout: 15000, windowsHide: true,
    env: { ...process.env, FORMA_EXE: exe, FORMA_OLD_PID: String(oldPid) },
  }).trim();
  const pid = Number(output);
  return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
}
function stopProcessTree(pid) {
  if (!pid) return;
  try { execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', timeout: 15000, windowsHide: true }); }
  catch { /* it may already have closed */ }
}

(async () => {
  const exe = process.env.FORMA_EXE, feed = process.env.FORMA_UPDATE_FEED, installer = process.env.FORMA_UPDATE_SETUP;
  const project = process.env.FORMA_UPDATE_PROJECT;
  if (process.platform !== 'win32' || !exe || !feed || !installer || !project) throw new Error('The installed app, local feed, installer and project paths are required on Windows.');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'forma-update-integration-'));
  let desktop, restartedPid, phase = 'launch';
  const appLog = [];
  try {
    desktop = await electron.launch({ executablePath: exe, env: { ...process.env, FORMA_TEST_DATA_DIR: path.join(temp, 'profile'), FORMA_TEST_SOFTWARE_GL: '1' }, timeout: 120000 });
    desktop.on('console', (message) => {
      const text = message.text(); appLog.push(text); if (appLog.length > 20) appLog.shift();
      console.log(`[app] ${text}`);
    });
    const oldPid = desktop.process()?.pid;
    if (!oldPid) throw new Error('Could not determine the original app process.');
    const page = await desktop.firstWindow({ timeout: 120000 });
    page.setDefaultTimeout(30000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.locator('#viewport-canvas canvas').waitFor({ timeout: 60000 });

    // Use the real packaged controller, updater, checksum verifier, IPC and
    // NSIS installer. Only the HTTPS transport and native save picker are
    // replaced. Pretend the running version is older so this build's own
    // genuine feed/installer can exercise an upgrade without a second release.
    await desktop.evaluate(({ dialog, session }, fixture) => {
      const controller = globalThis.__formaTestUpdates;
      if (!controller?.state.supported) throw new Error('Installer did not enable updates.');
      const updater = controller.updater;
      controller.state.currentVersion = '0.0.0';
      updater.currentVersion = new updater.currentVersion.constructor('0.0.0');
      globalThis.__formaIntegrationCorrupt = true;
      globalThis.__formaIntegrationRequests = [];
      const files = process.getBuiltinModule('fs').promises;
      session.fromPartition('electron-updater').protocol.handle('https', async (request) => {
        const url = new URL(request.url);
        globalThis.__formaIntegrationRequests.push(url.pathname);
        const prefix = '/lifeemotorola/presence-guard/releases/download/creator-downloads/';
        if (url.hostname !== 'github.com' || !url.pathname.startsWith(prefix)) return new Response('', { status: 404 });
        const name = url.pathname.slice(prefix.length);
        if (name === 'forma-studio.yml') return new Response(await files.readFile(fixture.feed), { headers: { 'content-type': 'application/yaml' } });
        if (name === fixture.name) {
          const bytes = await files.readFile(fixture.installer);
          if (globalThis.__formaIntegrationCorrupt) bytes[0] ^= 1;
          return new Response(bytes, { headers: { 'content-type': 'application/octet-stream', 'content-length': String(bytes.length) } });
        }
        // Missing blockmaps force the real updater to fall back to a full download.
        return new Response('', { status: 404 });
      });
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: fixture.project });
      // If the test itself fails, cleanup may close an unsaved test scene.
      dialog.showMessageBoxSync = () => 1;
    }, { feed, installer, project, name: path.basename(installer) });

    phase = 'check and reject corrupted download';
    await page.locator('#file-menu summary').click();
    await page.locator('#open-updates').click();
    await page.locator('#updates-check').click();
    await page.locator('#updates-download').waitFor({ state: 'visible', timeout: 60000 });
    await page.locator('#updates-download').click();
    await page.waitForFunction(() => document.querySelector('#updates-status').textContent.includes('Could not'), null, { timeout: 180000 });
    assert.equal(await page.locator('#updates-install').isVisible(), false, 'a checksum failure must never offer installation');

    phase = 'download verified installer';
    await desktop.evaluate(() => { globalThis.__formaIntegrationCorrupt = false; });
    await page.locator('#updates-check').click();
    await page.locator('#updates-download').waitFor({ state: 'visible', timeout: 60000 });
    await page.locator('#updates-download').click();
    await page.locator('#updates-install').waitFor({ state: 'visible', timeout: 180000 });
    const requests = await desktop.evaluate(() => globalThis.__formaIntegrationRequests);
    assert.ok(requests.some((url) => url.endsWith('/forma-studio.yml')), 'the real updater must request the channel');
    assert.ok(requests.filter((url) => url.endsWith(`/${path.basename(installer)}`)).length >= 2, 'both full installer downloads must be requested');

    phase = 'save, launch NSIS and restart';
    await page.locator('#updates-close').click();
    await page.getByRole('button', { name: 'Cube', exact: true }).click();
    await page.locator('#file-menu summary').click();
    await page.locator('#open-updates').click();
    await page.locator('#updates-install').click();
    const closed = desktop.waitForEvent('close', { timeout: 180000 });
    try { await page.locator('#confirm-dialog').getByRole('button', { name: 'Save project', exact: true }).click(); }
    catch (error) { if (!/closed|destroyed/i.test(error.message)) throw error; }
    await closed;
    desktop = null;
    const saved = JSON.parse(await fs.readFile(project, 'utf8'));
    assert.ok(saved.objects.some((object) => object.name === 'Cube 01'), 'the project must be saved before installing');
    restartedPid = await eventually(() => restartedProcess(exe, oldPid), 'the installed app to restart after the NSIS update', 180000);
    // Give the relaunched app a moment to remain running; later uninstall can
    // then run without the test's restarted process holding its files open.
    await wait(3000);
    assert.equal(restartedProcess(exe, oldPid), restartedPid, 'the relaunched app should remain running');
    assert.deepEqual(errors, []);
    stopProcessTree(restartedPid); restartedPid = null;
    console.log('Installed updater: local HTTPS fixture, checksum rejection, full download, save, actual NSIS launch and restart passed.');
  } catch (error) {
    const detail = [`During ${phase}: ${error.stack || error}`, ...appLog.slice(-8)].join('\n').slice(0, 10000);
    console.error(detail);
    if (process.env.GITHUB_ACTIONS) {
      const escaped = detail.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
      console.error(`::error title=Installed updater integration::${escaped}`);
    }
    throw error;
  } finally {
    if (desktop) await desktop.close().catch(() => {});
    stopProcessTree(restartedPid);
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  }
})().catch(() => { process.exitCode = 1; });
