/* Real Windows Electron integration: offline model, isolation and WAV export. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { _electron: electron } = require('playwright-core');

(async () => {
  const root = path.resolve(__dirname, '..');
  const exe = path.resolve(process.env.STEMBLOOM_EXE || path.join(root, 'out', 'StemBloom-win32-x64', 'StemBloom.exe'));
  if (!fs.existsSync(exe)) throw new Error(`Packaged Windows app is missing: ${exe}`);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'stembloom-smoke-'));
  let desktop;
  try {
    const { encodeWav } = await import(pathToFileURL(path.join(root, 'src', 'audio-utils.js')).href);
    const n = Math.floor(44100 * 1.25), left = new Float32Array(n), right = new Float32Array(n);
    for (let i = 0; i < n; i++) { const t = i / 44100; left[i] = 0.2 * Math.sin(2 * Math.PI * 90 * t) + 0.12 * Math.sin(2 * Math.PI * 350 * t); right[i] = left[i] * 0.8; }
    const input = Buffer.from(encodeWav([left, right]).buffer);
    // Test that exporting all never overwrites an existing file.
    fs.writeFileSync(path.join(temp, 'sample-vocals.wav'), 'keep this file');
    desktop = await electron.launch({ executablePath: exe, timeout: 60000 });
    const page = await desktop.firstWindow({ timeout: 60000 });
    const errors = [], diagnostics = [];
    page.on('pageerror', (error) => { errors.push(error.message); diagnostics.push(`pageerror: ${error.message}`); });
    page.on('console', (message) => { if (message.type() === 'error') diagnostics.push(`console: ${message.text()}`); });
    page.on('requestfailed', (request) => diagnostics.push(`request failed: ${request.url()} ${request.failure()?.errorText}`));
    page.on('response', (response) => { if (response.status() >= 400) diagnostics.push(`HTTP ${response.status()}: ${response.url()}`); });
    // Exercise the very first launch, not a forced reload that could mask a
    // startup race in the packaged application.
    try {
      await page.locator('h1').waitFor({ state: 'visible', timeout: 30000 });
      assert.match(await page.locator('h1').innerText(), /Every sound has/);
      assert.match(page.url(), /^stembloom:\/\/app\//);
    }
    catch (error) {
      const state = await page.evaluate(() => {
        const heading = document.querySelector('h1'), box = heading?.getBoundingClientRect(), style = heading && getComputedStyle(heading);
        return { url: location.href, origin: location.origin, title: document.title, visibility: document.visibilityState, heading: heading?.innerText, headingBox: box && { width: box.width, height: box.height }, headingStyle: style && { display: style.display, visibility: style.visibility }, body: document.body?.innerText?.slice(0, 1000) };
      }).catch(() => null);
      const windowState = await desktop.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; return { visible: win?.isVisible(), minimized: win?.isMinimized() }; }).catch(() => null);
      throw new Error(`Windows app did not render: ${error.message}. ${JSON.stringify({ state, windowState, diagnostics })}`);
    }
    assert.deepEqual(await page.evaluate(() => ({ require: typeof window.require, process: typeof window.process, bridge: typeof window.stemBloom })), { require: 'undefined', process: 'undefined', bridge: 'object' });
    assert.equal(await page.evaluate(async () => { try { await fetch('https://example.com/'); return false; } catch { return true; } }), true, 'network requests must be blocked');
    console.log('Secure local origin:', await page.evaluate(() => ({ origin: location.origin, isolated: crossOriginIsolated })));
    await desktop.evaluate(({ dialog }, destination) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [destination] });
      dialog.showSaveDialog = async (_window, options) => ({ canceled: false, filePath: require('node:path').join(destination, options.defaultPath) });
    }, temp);
    await page.locator('input[type=file]').setInputFiles({ name: 'sample.wav', mimeType: 'audio/wav', buffer: input });
    await page.getByRole('button', { name: 'Separate track' }).click();
    await Promise.race([
      page.getByText('4 TRACKS READY').waitFor({ timeout: 240000 }),
      page.getByRole('alert').waitFor({ timeout: 240000 }).then(async () => { throw new Error(`Separation failed: ${await page.getByRole('alert').innerText()}; ${diagnostics.join(' | ')}`); }),
    ]);
    await page.getByRole('button', { name: 'Export all' }).click();
    await page.getByText(/Saved all four WAV files/).waitFor({ timeout: 60000 });
    assert.equal(fs.readFileSync(path.join(temp, 'sample-vocals.wav'), 'utf8'), 'keep this file');
    const names = ['sample-vocals (1).wav', 'sample-drums.wav', 'sample-bass.wav', 'sample-other.wav'];
    for (const name of names) {
      const bytes = fs.readFileSync(path.join(temp, name));
      assert.equal(bytes.toString('ascii', 0, 4), 'RIFF'); assert.equal(bytes.toString('ascii', 8, 12), 'WAVE');
      assert.equal(bytes.readUInt16LE(22), 2); assert.equal(bytes.readUInt32LE(24), 44100); assert.equal((bytes.length - 44) / 4, n);
      assert.ok(bytes.subarray(44).some((sample) => sample !== 0), `${name} must not be silent`);
    }
    assert.deepEqual(errors, []);
    console.log('Packaged Windows app: offline inference, four WAV exports, overwrite protection and renderer isolation passed.');
  } finally {
    if (desktop) await desktop.close().catch(() => {});
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
})().catch((error) => {
  console.error(error);
  if (process.env.GITHUB_ACTIONS === 'true') {
    const message = String(error.stack || error).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
    console.log(`::error title=StemBloom Windows integration failed::${message}`);
  }
  process.exitCode = 1;
});
