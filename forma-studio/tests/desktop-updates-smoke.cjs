/* Installed-edition update UI smoke test. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');

(async () => {
  const exe = path.resolve(process.env.FORMA_EXE || '');
  if (!process.env.FORMA_EXE) throw new Error('FORMA_EXE must point to the installed FormaStudio.exe');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'forma-updates-test-'));
  const projectPath = path.join(temp, 'saved-before-update.forma');
  let desktop;
  try {
    desktop = await electron.launch({ executablePath: exe, env: { ...process.env, FORMA_TEST_DATA_DIR: path.join(temp, 'profile'), FORMA_TEST_SOFTWARE_GL: '1' }, timeout: 120000 });
    const page = await desktop.firstWindow({ timeout: 120000 });
    page.setDefaultTimeout(30000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.locator('#viewport-canvas canvas').waitFor({ timeout: 60000 });
    // The real installed app, bridge, settings and project write are used.
    // Only network responses, the final installer launch and native save picker
    // are stubbed through Electron's main-process debugger.
    await desktop.evaluate(({ dialog }, file) => {
      const controller = globalThis.__formaTestUpdates;
      if (!controller?.state.supported) throw new Error('Installer did not enable updates');
      const updater = controller.updater;
      const checksum = Buffer.alloc(64, 7).toString('base64');
      globalThis.__updateTestCalls = [];
      updater.checkForUpdates = async () => {
        globalThis.__updateTestCalls.push('check');
        return { isUpdateAvailable: true, updateInfo: { version: '99.0.0', files: [{ url: 'FormaStudio-Setup-99.0.0.exe', size: 123456, sha512: checksum }], path: 'FormaStudio-Setup-99.0.0.exe', sha512: checksum } };
      };
      updater.downloadUpdate = async () => { globalThis.__updateTestCalls.push('download'); updater.emit('download-progress', { percent: 50 }); };
      updater.quitAndInstall = (...args) => { globalThis.__updateTestCalls.push(['install', ...args]); };
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    }, projectPath);
    await page.locator('#file-menu summary').click();
    await page.locator('#open-updates').click();
    assert.equal(await page.locator('#updates-auto').isChecked(), false);
    assert.match(await page.locator('#updates-status').textContent(), /Check for a newer version/);
    await page.locator('#updates-auto').check();
    await page.waitForFunction(() => document.querySelector('#updates-auto').checked && !document.querySelector('#updates-auto').disabled);
    const settings = JSON.parse(await fs.readFile(path.join(temp, 'profile', 'update-settings.json'), 'utf8'));
    assert.equal(settings.autoCheck, true);
    await page.locator('#updates-auto').uncheck();
    await page.waitForFunction(() => !document.querySelector('#updates-auto').checked && !document.querySelector('#updates-auto').disabled);
    await page.locator('#updates-check').click();
    await page.locator('#updates-download').waitFor({ state: 'visible' });
    assert.match(await page.locator('#updates-status').textContent(), /99\.0\.0 is available/);
    await page.locator('#updates-download').click();
    await page.locator('#updates-install').waitFor({ state: 'visible' });
    await page.locator('#updates-close').click();
    await page.getByRole('button', { name: 'Cube', exact: true }).click();
    await page.locator('#file-menu summary').click(); await page.locator('#open-updates').click();
    await page.locator('#updates-install').click();
    await page.locator('#confirm-dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.deepEqual(await desktop.evaluate(() => globalThis.__updateTestCalls), ['check', 'download']);
    assert.equal(await page.locator('#dirty-indicator').isVisible(), true);
    await page.locator('#updates-install').click();
    await page.locator('#confirm-dialog').getByRole('button', { name: 'Save project', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#updates-status').textContent.includes('Starting the installer'));
    const project = JSON.parse(await fs.readFile(projectPath, 'utf8'));
    assert.ok(project.objects.some((object) => object.name === 'Cube 01'));
    assert.deepEqual(await desktop.evaluate(() => globalThis.__updateTestCalls), ['check', 'download', ['install', false, true]]);
    assert.deepEqual(errors, []);
    await desktop.close(); desktop = null;
    console.log('Installed edition: update preference, check, download, canceled restart and save-before-install passed with a simulated feed and installer.');
  } finally {
    if (desktop) await desktop.close().catch(() => {});
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  }
})().catch((error) => { console.error('Installed update smoke test failed:', error); process.exitCode = 1; });
