/* Exercise the actual packaged Windows app, native dialogs and both ZIP engines. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { _electron: electron } = require('playwright-core');
(async () => {
  if (process.platform !== 'win32') throw new Error('The packaged Windows smoke test must run on Windows.');
  const root = path.resolve(__dirname, '..'), exe = path.resolve(process.env.ZIPBLOOM_EXE || path.join(root, 'out', 'ZipBloom-win32-x64', 'ZipBloom.exe'));
  if (!fs.existsSync(exe)) throw new Error(`Packaged Windows app is missing: ${exe}`);
  const { encryptedZip, make7z } = await import(pathToFileURL(path.join(root, 'tests', 'helpers.mjs')).href);
  const temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'zipbloom-smoke-')), destination = path.join(temp, 'output');
  let app;
  try {
    await fsp.mkdir(destination); await fsp.mkdir(path.join(destination, 'sample'));
    await fsp.writeFile(path.join(destination, 'sample', 'keep.txt'), 'do not overwrite');
    const sample = path.join(temp, 'sample.zip'); await fsp.writeFile(sample, await encryptedZip('folder/secret.txt', 'a real packaged extraction', 'known-password'));
    const special = 'literal [abc] & file.txt', text = 'A real extra compression method, extracted locally.\n'.repeat(8000);
    await fsp.writeFile(path.join(temp, special), text); make7z('unusual.zip', [special], { cwd: temp, method: 'BZip2', password: 'another-password' });
    const unusual = path.join(temp, 'unusual.zip');
    app = await electron.launch({ executablePath: exe, timeout: 60000 });
    const page = await app.firstWindow({ timeout: 60000 }), errors = [], diagnostics = [];
    page.on('pageerror', (error) => { errors.push(error.message); diagnostics.push(`pageerror: ${error.message}`); });
    page.on('console', (message) => { if (message.type() === 'error') diagnostics.push(`console: ${message.text()}`); });
    page.on('requestfailed', (request) => diagnostics.push(`request failed: ${request.url()} ${request.failure()?.errorText}`));
    await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0], contents = win.webContents;
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => { contents.removeListener('did-stop-loading', ready); reject(new Error('Initial navigation timed out.')); }, 30000);
        function ready() { if (contents.getURL().startsWith('zipbloom://app/') && !contents.isLoading()) { clearTimeout(timer); contents.removeListener('did-stop-loading', ready); resolve(); } }
        contents.on('did-stop-loading', ready); ready();
      });
    });
    await page.getByRole('heading', { name: /A little more room to breathe/ }).waitFor({ timeout: 30000 });
    const state = await page.evaluate(() => ({ origin: location.origin, bridge: typeof window.zipBloom, require: typeof window.require, process: typeof window.process, visible: document.visibilityState }));
    assert.deepEqual(state, { origin: 'zipbloom://app', bridge: 'object', require: 'undefined', process: 'undefined', visible: 'visible' });
    assert.equal(await page.evaluate(async () => { try { await fetch('https://example.com/'); return false; } catch { return true; } }), true, 'external network requests must be blocked');
    await app.evaluate(({ dialog }, choices) => {
      const queue = [...choices];
      dialog.showOpenDialog = async () => {
        const value = queue.shift(); if (!value) throw new Error('Unexpected file dialog.');
        return { canceled: false, filePaths: [value] };
      };
    }, [sample, destination, unusual]);
    await page.getByRole('button', { name: 'Choose a ZIP file' }).click();
    await page.getByText('sample.zip', { exact: true }).waitFor({ timeout: 30000 });
    assert.equal(await page.getByRole('checkbox', { name: 'Select folder/secret.txt' }).isChecked(), true);
    await page.getByRole('button', { name: /Choose a folder/ }).click();
    await page.getByLabel('ARCHIVE PASSWORD').fill('incorrect'); await page.getByRole('button', { name: 'Extract selected' }).click();
    await page.getByRole('alert').waitFor({ timeout: 30000 });
    assert.match(await page.getByRole('alert').innerText(), /password.*incorrect/i);
    assert.deepEqual(await fsp.readdir(destination), ['sample']);
    await page.getByLabel('ARCHIVE PASSWORD').fill('known-password'); await page.getByRole('button', { name: 'Extract selected' }).click();
    await page.getByText('All unpacked!').waitFor({ timeout: 60000 });
    assert.equal(await fsp.readFile(path.join(destination, 'sample', 'keep.txt'), 'utf8'), 'do not overwrite');
    assert.equal(await fsp.readFile(path.join(destination, 'sample (1)', 'folder', 'secret.txt'), 'utf8'), 'a real packaged extraction');
    assert.equal(await page.getByLabel('ARCHIVE PASSWORD').inputValue(), '');

    await page.getByRole('button', { name: 'Open another ZIP' }).click();
    await page.getByText('unusual.zip', { exact: true }).waitFor({ timeout: 30000 });
    await page.getByLabel('ARCHIVE PASSWORD').fill('another-password'); await page.getByRole('button', { name: 'Extract selected' }).click();
    try { await page.getByText('All unpacked!').waitFor({ timeout: 60000 }); }
    catch (error) { throw new Error(`Packaged 7-Zip fallback failed: ${error.message}; ${diagnostics.join(' | ')}; ${await page.getByRole('alert').allInnerTexts()}`); }
    assert.equal(await fsp.readFile(path.join(destination, 'unusual', special), 'utf8'), text);
    assert.ok(!(await fsp.readdir(destination)).some((name) => name.startsWith('.zipbloom-')));
    assert.deepEqual(errors, []);
    console.log('Packaged Windows app: first launch, isolation, AES password handling, selected extraction, overwrite protection and BZip2/AES fallback passed.');
  } finally {
    if (app) await app.close().catch(() => {});
    await fsp.rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
})().catch((error) => {
  console.error(error);
  if (process.env.GITHUB_ACTIONS === 'true') console.log(`::error title=ZipBloom packaged Windows test failed::${String(error.stack || error).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')}`);
  process.exitCode = 1;
});
