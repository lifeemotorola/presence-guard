/* Real Windows Electron integration: first launch, offline AI and WAV export. */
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
    fs.writeFileSync(path.join(temp, 'sample-vocals.wav'), 'keep this file');
    desktop = await electron.launch({ executablePath: exe, timeout: 60000 });
    const page = await desktop.firstWindow({ timeout: 60000 });
    const errors = [], diagnostics = [];
    page.on('pageerror', (error) => { errors.push(error.message); diagnostics.push(`pageerror: ${error.message}`); });
    page.on('console', (message) => { if (message.type() === 'error') diagnostics.push(`console: ${message.text()}`); });
    page.on('requestfailed', (request) => diagnostics.push(`request failed: ${request.url()} ${request.failure()?.errorText}`));
    page.on('response', (response) => { if (response.status() >= 400) diagnostics.push(`HTTP ${response.status()}: ${response.url()}`); });

    // Wait for Electron's initial navigation in the main process. Playwright's
    // injected locator context can attach to the initial blank document before
    // COOP replaces it, so use DOM evaluation after the real page has loaded.
    const windowState = await desktop.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0], contents = win.webContents;
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => { contents.removeListener('did-stop-loading', ready); reject(new Error('Initial navigation timed out.')); }, 30000);
        function ready() {
          if (contents.getURL().startsWith('stembloom://app/') && !contents.isLoading()) {
            clearTimeout(timer); contents.removeListener('did-stop-loading', ready); resolve();
          }
        }
        contents.on('did-stop-loading', ready); ready();
      });
      return { url: contents.getURL(), visible: win.isVisible() };
    });
    assert.match(windowState.url, /^stembloom:\/\/app\//); assert.equal(windowState.visible, true, 'window must be visible on first launch');
    const waitForText = async (selector, text, timeout = 30000) => page.evaluate(({ selector, text, timeout }) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => { observer.disconnect(); reject(new Error(`Timed out waiting for ${text}. ${document.querySelector('[role=alert]')?.innerText || ''}`)); }, timeout);
      const observer = new MutationObserver(check);
      function check() {
        const alert = document.querySelector('[role=alert]');
        if (alert) { clearTimeout(timer); observer.disconnect(); reject(new Error(alert.innerText)); return; }
        const element = [...document.querySelectorAll(selector)].find((node) => node.textContent.includes(text));
        if (element) { clearTimeout(timer); observer.disconnect(); resolve(element.textContent); }
      }
      observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true }); check();
    }), { selector, text, timeout });
    await waitForText('h1', 'Every sound has');
    const initial = await page.evaluate(() => ({
      require: typeof window.require, process: typeof window.process, bridge: typeof window.stemBloom,
      origin: location.origin, visible: document.visibilityState, heading: document.querySelector('h1')?.innerText,
    }));
    assert.equal(initial.require, 'undefined'); assert.equal(initial.process, 'undefined'); assert.equal(initial.bridge, 'object');
    assert.equal(initial.origin, 'stembloom://app'); assert.equal(initial.visible, 'visible'); assert.match(initial.heading, /Every sound has/);
    assert.equal(await page.evaluate(async () => { try { await fetch('https://example.com/'); return false; } catch { return true; } }), true, 'network requests must be blocked');
    await desktop.evaluate(({ dialog }, destination) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [destination] });
      dialog.showSaveDialog = async (_window, options) => ({ canceled: false, filePath: require('node:path').join(destination, options.defaultPath) });
    }, temp);
    await page.evaluate((encoded) => {
      const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
      const file = new File([bytes], 'sample.wav', { type: 'audio/wav' });
      const data = new DataTransfer(); data.items.add(file);
      const input = document.querySelector('input[type=file]'); input.files = data.files; input.dispatchEvent(new Event('change', { bubbles: true }));
    }, input.toString('base64'));
    await waitForText('button', 'Separate track');
    await page.evaluate(() => [...document.querySelectorAll('button')].find((button) => button.textContent.includes('Separate track')).click());
    try { await waitForText('.stem-status', '4 TRACKS READY', 240000); }
    catch (error) { throw new Error(`First-launch separation failed: ${error.message}; ${diagnostics.join(' | ')}`); }
    await page.evaluate(() => [...document.querySelectorAll('button')].find((button) => button.textContent.includes('Export all')).click());
    await waitForText('[role=status]', 'Saved all four WAV files', 60000);
    assert.equal(fs.readFileSync(path.join(temp, 'sample-vocals.wav'), 'utf8'), 'keep this file');
    for (const name of ['sample-vocals (1).wav', 'sample-drums.wav', 'sample-bass.wav', 'sample-other.wav']) {
      const bytes = fs.readFileSync(path.join(temp, name));
      assert.equal(bytes.toString('ascii', 0, 4), 'RIFF'); assert.equal(bytes.toString('ascii', 8, 12), 'WAVE');
      assert.equal(bytes.readUInt16LE(22), 2); assert.equal(bytes.readUInt32LE(24), 44100); assert.equal((bytes.length - 44) / 4, n);
      assert.ok(bytes.subarray(44).some((sample) => sample !== 0), `${name} must not be silent`);
    }
    // Exercise the actual five-head graph in the packaged app, offline. This
    // checks wiring and exports only, not perceptual separation quality.
    await page.evaluate(() => {
      window.confirm = () => true;
      const radio = [...document.querySelectorAll('input[type=radio]')].find((input) => input.value === 'instruments');
      radio.click();
    });
    await page.evaluate((encoded) => {
      const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
      const file = new File([bytes], 'instruments.wav', { type: 'audio/wav' });
      const data = new DataTransfer(); data.items.add(file);
      const input = document.querySelector('input[type=file]'); input.files = data.files; input.dispatchEvent(new Event('change', { bubbles: true }));
    }, input.toString('base64'));
    await waitForText('button', 'Separate track');
    const enabled = await page.evaluate(() => ![...document.querySelectorAll('button')].find((button) => button.textContent.includes('Separate track')).disabled);
    assert.equal(enabled, true, 'the packaged instrument model must be available');
    const instrumentStarted = Date.now();
    await page.evaluate(() => [...document.querySelectorAll('button')].find((button) => button.textContent.includes('Separate track')).click());
    try { await waitForText('.stem-status', '5 TRACKS READY', 600000); }
    catch (error) { throw new Error(`Instrument separation failed: ${error.message}; ${diagnostics.join(' | ')}`); }
    await waitForText('[role=status]', 'Native local CPU engine used');
    console.log(`Packaged native instrument separation took ${((Date.now() - instrumentStarted) / 1000).toFixed(2)} seconds including startup.`);
    const names = await page.evaluate(() => [...document.querySelectorAll('.track-name strong')].map((el) => el.textContent));
    assert.deepEqual(names, ['Drums', 'Piano', 'Guitar', 'Violin', 'Flute']);
    await page.evaluate(() => document.querySelector('[aria-label="Solo Violin"]').click());
    await page.evaluate(() => document.querySelector('[aria-label="Play"]').click());
    await page.evaluate(() => [...document.querySelectorAll('button')].find((button) => button.textContent.includes('Export all')).click());
    await waitForText('[role=status]', 'Saved all five WAV files', 60000);
    for (const name of ['drums', 'piano', 'guitar', 'violin', 'flute']) {
      const bytes = fs.readFileSync(path.join(temp, `instruments-${name}.wav`));
      assert.equal(bytes.toString('ascii', 0, 4), 'RIFF'); assert.equal(bytes.toString('ascii', 8, 12), 'WAVE');
      assert.equal(bytes.readUInt16LE(22), 2); assert.equal(bytes.readUInt32LE(24), 44100); assert.equal((bytes.length - 44) / 4, n);
    }
    await page.evaluate(() => [...document.querySelectorAll('button')].find((button) => button.textContent.includes('Separate again')).click());
    await waitForText('.progress-area', 'Estimating individual instruments', 180000);
    await page.evaluate(() => [...document.querySelectorAll('button')].find((button) => button.textContent.includes('Cancel')).click());
    await waitForText('[role=status]', 'Separation cancelled');
    assert.deepEqual(errors, []);
    console.log('Packaged Windows app: offline four-stem and five-instrument inference, WAV exports, cancellation, overwrite protection and renderer isolation passed.');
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
