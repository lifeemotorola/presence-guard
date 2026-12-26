import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { browserOptions } from '../browser/browser-helper.mjs';
import { encodeWav } from '../../src/audio-utils.js';

// Opt-in: this test needs the 218 MB model and separately recorded fixture
// prepared by the instrument-probe workflow. It validates the real production
// worker and exports, not perceptual quality or instrument presence.
test('production instrument worker runs offline and exports five estimates', {
  timeout: 600000,
  skip: process.env.STEMBLOOM_TEST_INSTRUMENTS !== '1',
}, async () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const fixture = process.env.STEMBLOOM_INSTRUMENT_FIXTURE;
  assert.ok(fixture, 'Set STEMBLOOM_INSTRUMENT_FIXTURE to the prepared notes.');
  const rate = 44100, length = 131072, mixture = new Float32Array(length);
  for (const name of ['piano', 'guitar', 'violin', 'flute']) {
    const samples = await readFile(join(fixture, `${name}.f32`));
    assert.equal(samples.length, length * 4);
    for (let i = 0; i < length; i++) mixture[i] += samples.readFloatLE(i * 4);
  }
  const headers = {
    'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; media-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'",
    'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Resource-Policy': 'same-origin',
  };
  const server = await preview({ root, configFile: join(root, 'vite.config.js'), logLevel: 'silent', preview: { host: '127.0.0.1', port: 0, strictPort: false, headers } });
  const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
  const options = await browserOptions();
  options.args = ['--no-sandbox', '--disable-dev-shm-usage'];
  const browser = await chromium.launch(options);
  try {
    const page = await browser.newPage({ acceptDownloads: true }), external = [], errors = [];
    page.on('request', (request) => { if (!request.url().startsWith(url) && !request.url().startsWith('blob:') && !request.url().startsWith('data:')) external.push(request.url()); });
    page.on('pageerror', (error) => errors.push(error.message));
    // A missing/broken native engine must fall back to the verified WASM model.
    await page.addInitScript(() => {
      window.__nativeStarts = 0;
      window.stemBloom = {
        async startInstrumentEngine() { window.__nativeStarts++; throw new Error('Simulated native startup failure'); },
        async runInstrumentWindow() { throw new Error('Native engine must not be used'); },
        async stopInstrumentEngine() { return true; },
      };
    });
    await page.goto(url, { waitUntil: 'networkidle' });
    assert.equal(await page.evaluate(() => crossOriginIsolated), true);
    await page.getByRole('radio', { name: /Instrument focus/i }).check();
    await page.locator('input[type=file]').setInputFiles({ name: 'mixture.wav', mimeType: 'audio/wav', buffer: Buffer.from(encodeWav([mixture, mixture]).buffer) });
    const separate = page.getByRole('button', { name: 'Separate track' });
    await separate.waitFor();
    assert.equal(await separate.isEnabled(), true, 'The verified model must be detected.');
    await separate.click();
    const completion = page.getByText('5 TRACKS READY');
    try { await completion.waitFor({ timeout: 540000 }); }
    catch (error) { throw new Error(`${error.message}; UI error: ${await page.locator('[role=alert]').allTextContents()}`); }
    assert.equal(await page.evaluate(() => window.__nativeStarts), 1);
    assert.match(await page.getByRole('status').innerText(), /Compatible local engine used/);
    assert.match(await page.locator('.transport-track').innerText(), /Original audio/);
    const metrics = [];
    for (const name of ['Drums', 'Piano', 'Guitar', 'Violin', 'Flute']) {
      assert.equal(await page.getByRole('button', { name: `Solo ${name}` }).isEnabled(), true);
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: `Export ${name} as WAV` }).click()]);
      const bytes = await readFile(await download.path());
      assert.equal(download.suggestedFilename(), `mixture-${name.toLowerCase()}.wav`);
      assert.equal(bytes.toString('ascii', 0, 4), 'RIFF'); assert.equal(bytes.toString('ascii', 8, 12), 'WAVE');
      assert.equal(bytes.readUInt16LE(22), 2); assert.equal(bytes.readUInt32LE(24), rate); assert.equal((bytes.length - 44) / 4, length);
      let energy = 0;
      for (let i = 44; i < bytes.length; i += 2) { const value = bytes.readInt16LE(i) / 32768; energy += value * value; }
      metrics.push(Math.sqrt(energy / ((bytes.length - 44) / 2)));
    }
    assert.ok(metrics.filter((value) => value > 0.00001).length >= 2, 'A non-silent mixture should yield multiple non-silent estimates.');
    assert.ok(new Set(metrics.map((value) => value.toFixed(6))).size >= 3, 'The outputs must not all be identical.');
    await page.getByRole('button', { name: 'Solo Violin' }).click();
    assert.equal(await page.getByRole('button', { name: 'Unsolo Violin' }).getAttribute('aria-pressed'), 'true');
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await page.getByRole('button', { name: 'Pause', exact: true }).waitFor();
    page.on('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'Separate again' }).click();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByText(/Separation cancelled/).waitFor();
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    console.log(`Instrument export RMS (diagnostic only): ${metrics.map((value) => value.toFixed(6)).join(', ')}`);
  } finally { await browser.close(); await new Promise((resolveClose) => server.httpServer.close(resolveClose)); }
});
