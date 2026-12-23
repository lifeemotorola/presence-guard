import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { browserOptions } from '../browser/browser-helper.mjs';
import { encodeWav } from '../../src/audio-utils.js';

// Real 192-frame SCNet inference on a synthetic stereo signal, using the
// production bundle. This checks functionality, not separation quality.
test('production app returns four distinct local WAV stems without external requests', { timeout: 300000 }, async () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const headers = {
    'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; media-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'",
    'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Resource-Policy': 'same-origin',
  };
  const server = await preview({ root, configFile: join(root, 'vite.config.js'), logLevel: 'silent', preview: { host: '127.0.0.1', port: 0, strictPort: false, headers } });
  const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
  const options = await browserOptions();
  // Avoid serverless Chromium's --single-process/site-isolation-disabling
  // flags here so this exercises the desktop app's isolated, threaded path.
  options.args = ['--no-sandbox', '--disable-dev-shm-usage'];
  const browser = await chromium.launch(options);
  try {
    const page = await browser.newPage({ acceptDownloads: true }), external = [], errors = [];
    page.on('request', (request) => { if (!request.url().startsWith(url) && !request.url().startsWith('blob:') && !request.url().startsWith('data:')) external.push(request.url()); });
    page.on('pageerror', (error) => errors.push(error.message));
    const rate = 44100, length = Math.floor(rate * 1.25), left = new Float32Array(length), right = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const t = i / rate, drum = Math.exp(-(i % 11025) / 700) * Math.sin(2 * Math.PI * 76 * t);
      const voiceLike = 0.12 * Math.sin(2 * Math.PI * (320 + 20 * Math.sin(2 * Math.PI * 3 * t)) * t), bass = 0.16 * Math.sin(2 * Math.PI * 90 * t);
      left[i] = 0.16 * drum + voiceLike + bass; right[i] = 0.13 * drum + voiceLike * 0.8 + bass;
    }
    await page.goto(url, { waitUntil: 'networkidle' });
    assert.equal(await page.evaluate(() => crossOriginIsolated), true, 'production security headers should permit isolated local WASM threads');
    await page.locator('input[type=file]').setInputFiles({ name: 'test.wav', mimeType: 'audio/wav', buffer: Buffer.from(encodeWav([left, right]).buffer) });
    await page.getByRole('button', { name: 'Separate track' }).click();
    await page.getByText('4 TRACKS READY').waitFor({ timeout: 240000 });
    const metrics = [];
    for (const stem of ['Vocals', 'Drums', 'Bass', 'Other']) {
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: `Export ${stem} as WAV` }).click()]);
      assert.equal(download.suggestedFilename(), `test-${stem.toLowerCase()}.wav`);
      const bytes = await readFile(await download.path());
      assert.equal(bytes.toString('ascii', 0, 4), 'RIFF'); assert.equal(bytes.toString('ascii', 8, 12), 'WAVE');
      assert.equal(bytes.readUInt16LE(22), 2); assert.equal(bytes.readUInt32LE(24), rate); assert.equal((bytes.length - 44) / 4, length);
      let energy = 0; for (let i = 44; i < bytes.length; i += 2) { const value = bytes.readInt16LE(i) / 32768; energy += value * value; }
      const rms = Math.sqrt(energy / ((bytes.length - 44) / 2)); assert.ok(rms > 0.00001 && rms < 2, `${stem} audio should be non-silent`); metrics.push(rms.toFixed(5));
    }
    assert.ok(new Set(metrics).size >= 3, 'stems must not all be identical');
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
  } finally { await browser.close(); await new Promise((resolveClose) => server.httpServer.close(resolveClose)); }
});
