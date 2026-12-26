import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import AxeBuilder from '@axe-core/playwright';
import { browserOptions, startTestServer } from './browser-helper.mjs';
import { encodeWav } from '../../src/audio-utils.js';

function testWav() {
  const n = 44100, left = new Float32Array(n), right = new Float32Array(n);
  for (let i = 0; i < n; i++) { left[i] = Math.sin(i * 0.03) * 0.25; right[i] = left[i] * 0.8; }
  return Buffer.from(encodeWav([left, right]).buffer);
}
async function assertAccessible(page) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  assert.deepEqual(result.violations.map(({ id, nodes }) => ({ id, nodes: nodes.map((node) => node.target) })), []);
}

test('studio workflow: import, cancel, mix, export, help, and responsive layout', { timeout: 120000 }, async () => {
  const { server, url } = await startTestServer(); const browser = await chromium.launch(await browserOptions());
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
    const page = await context.newPage();
    const errors = [], external = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('request', (request) => { if (!request.url().startsWith(url) && !request.url().startsWith('blob:') && !request.url().startsWith('data:')) external.push(request.url()); });
    // UI tests use deterministic workers; real models are exercised separately.
    await page.route('**/models/mega53-five.onnx', (route) => route.fulfill({ status: 200, headers: { 'content-length': '217553438' }, body: '' }));
    await page.addInitScript(() => {
      window.__workerDelay = 120;
      window.Worker = class {
        constructor(url) { this.instruments = String(url).includes('instruments.worker'); }
        postMessage({ left, right, sampleRate }) {
          this.timer = setTimeout(() => {
            this.onmessage?.({ data: { type: 'phase', phase: 'Separating your song…' } });
            this.onmessage?.({ data: { type: 'progress', block: 1, totalBlocks: 1, ratio: 0.5 } });
            const names = this.instruments ? ['drums', 'piano', 'guitar', 'violin', 'flute'] : ['vocals', 'drums', 'bass', 'other'];
            const stems = Object.fromEntries(names.map((name, i) => [name, [left.map((v) => v * (i + 1) / 8), right.map((v) => v * (i + 1) / 8)]]));
            this.onmessage?.({ data: { type: 'complete', stems, sampleRate } });
          }, window.__workerDelay);
        }
        terminate() { clearTimeout(this.timer); }
      };
    });
    await page.goto(url, { waitUntil: 'networkidle' });
    assert.equal(await page.getByRole('button', { name: 'Export all' }).isDisabled(), true);
    await assertAccessible(page);
    await page.getByRole('button', { name: 'How it works' }).click();
    assert.equal(await page.getByRole('dialog').isVisible(), true);
    await page.keyboard.press('Escape'); assert.equal(await page.getByRole('dialog').count(), 0);
    await page.getByRole('button', { name: 'Privacy', exact: true }).click();
    assert.match(await page.getByRole('dialog').innerText(), /not uploaded/);
    await page.getByRole('button', { name: 'Close dialog' }).click();

    await page.locator('input[type=file]').setInputFiles({ name: 'song.wav', mimeType: 'audio/wav', buffer: testWav() });
    await page.getByRole('button', { name: 'Separate track' }).waitFor();
    await page.evaluate(() => { window.__workerDelay = 4000; });
    await page.getByRole('button', { name: 'Separate track' }).click();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.match(await page.getByRole('status').innerText(), /cancelled/i);
    await page.evaluate(() => { window.__workerDelay = 120; });
    await page.getByRole('button', { name: 'Separate track' }).click();
    await page.getByText('4 TRACKS READY').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Export all' }).isEnabled(), true);
    await assertAccessible(page);
    await page.getByRole('button', { name: 'Mute Vocals' }).click();
    assert.equal(await page.getByRole('button', { name: 'Unmute Vocals' }).getAttribute('aria-pressed'), 'true');
    await page.getByRole('button', { name: 'Solo Vocals' }).click();
    assert.equal(await page.getByRole('button', { name: 'Unsolo Vocals' }).getAttribute('aria-pressed'), 'true');
    assert.equal(await page.getByRole('button', { name: 'Mute Vocals' }).getAttribute('aria-pressed'), 'false');
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await page.getByRole('button', { name: 'Pause', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await page.getByRole('button', { name: 'Original', exact: true }).click();
    assert.match(await page.locator('.transport-track').innerText(), /Original audio/);
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export Vocals as WAV' }).click()]);
    assert.equal(download.suggestedFilename(), 'song-vocals.wav');
    const bytes = await readFile(await download.path()); assert.equal(bytes.toString('ascii', 0, 4), 'RIFF'); assert.equal(bytes.toString('ascii', 8, 12), 'WAVE');
    const [instrumental] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Instrumental WAV' }).click()]);
    assert.equal(instrumental.suggestedFilename(), 'song-instrumental.wav');
    const all = [];
    page.on('download', (item) => all.push(item.suggestedFilename()));
    await page.getByRole('button', { name: 'Export all' }).click();
    await page.getByText(/Downloads started for all four WAV files/).waitFor();
    assert.deepEqual(all.sort(), ['song-bass.wav', 'song-drums.wav', 'song-other.wav', 'song-vocals.wav']);

    // Switching modes does not relabel existing results; new results use five
    // independent mixer/export controls and start on the original audio.
    page.on('dialog', (dialog) => dialog.accept());
    await page.getByRole('radio', { name: /Instrument focus/i }).check();
    assert.match(await page.locator('.selection-note').innerText(), /next separation/);
    assert.equal(await page.getByRole('button', { name: 'Solo Vocals' }).count(), 1);
    await assertAccessible(page);
    await page.getByRole('button', { name: 'Separate again' }).click();
    await page.getByText('5 TRACKS READY').waitFor();
    for (const name of ['Drums', 'Piano', 'Guitar', 'Violin', 'Flute']) assert.equal(await page.getByRole('button', { name: `Solo ${name}` }).isEnabled(), true);
    assert.equal(await page.getByRole('button', { name: 'Instrumental WAV' }).count(), 0);
    assert.match(await page.locator('.transport-track').innerText(), /Original audio/);
    assert.match(await page.locator('.instrument-result-note').innerText(), /not a complete mix/);
    await page.getByRole('button', { name: 'Solo Violin' }).click();
    assert.equal(await page.getByRole('button', { name: 'Unsolo Violin' }).getAttribute('aria-pressed'), 'true');
    const instrumentDownloads = [];
    page.on('download', (item) => instrumentDownloads.push(item.suggestedFilename()));
    await page.getByRole('button', { name: 'Export all' }).click();
    await page.getByText(/Downloads started for all five WAV files/).waitFor();
    assert.deepEqual(instrumentDownloads.sort(), ['song-drums.wav', 'song-flute.wav', 'song-guitar.wav', 'song-piano.wav', 'song-violin.wav']);
    await assertAccessible(page);
    assert.deepEqual(errors, []); assert.deepEqual(external, []);

    await page.setViewportSize({ width: 375, height: 812 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'mobile layout must not overflow horizontally');
    assert.equal(await page.getByRole('button', { name: 'Export all' }).isVisible(), true);
    await assertAccessible(page);
  } finally { await browser.close(); await server.close(); }
});
