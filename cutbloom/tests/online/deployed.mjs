// Smoke-test the real published Pages site, not a local fixture.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { PNG } from 'pngjs';
import { unzipSync } from 'fflate';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const site = 'https://lifeemotorola.github.io/presence-guard/cutbloom-live/';
if (!process.env.CHROMIUM_PATH) throw new Error('Set CHROMIUM_PATH to Chrome or Chromium.');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-background-networking'] });
const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const blocked = [], errors = [], requests = [];
page.on('pageerror', (error) => errors.push(error.message));
await context.route('**/*', (route) => {
  const request = route.request();
  const url = new URL(request.url());
  requests.push({ url: request.url(), method: request.method() });
  if (request.method() !== 'GET' || ![new URL(site).origin, 'https://unpkg.com'].includes(url.origin)) {
    blocked.push(`${request.method()} ${url.origin}`);
    return route.abort();
  }
  return route.continue();
});
try {
  // Pages deploys asynchronously from the main-branch workflow. On main pushes,
  // wait for that exact snapshot rather than accidentally testing an older site.
  let expectedVersion;
  if (process.env.CUTBLOOM_WAIT_FOR_DEPLOY === '1') {
    expectedVersion = JSON.parse(await readFile(join(root, '../cutbloom-live/version.json'), 'utf8')).version;
    assert.match(expectedVersion, /^[a-f0-9]{24}$/);
    const deadline = Date.now() + 240000;
    let deployedVersion;
    do {
      try {
        const marker = await page.request.get(`${site}version.json?check=${Date.now()}`, { timeout: 10000 });
        if (marker.ok()) deployedVersion = (await marker.json()).version;
      } catch { /* Pages may still be deploying. */ }
      if (deployedVersion === expectedVersion) break;
      await delay(5000);
    } while (Date.now() < deadline);
    assert.equal(deployedVersion, expectedVersion, 'the latest main-branch snapshot should be published');
  }
  const response = await page.goto(`${site}?updated=${Date.now()}`, { waitUntil: 'networkidle', timeout: 60000 });
  assert.ok(response?.ok(), 'the online editor should be reachable');
  await page.getByText('Sample ready. Try the tools or upload your own image.').waitFor({ timeout: 60000 });
  assert.match(await page.locator('.file-info-copy').innerText(), /1,024 × 1,024 px/, 'the published sample must load at its real size');
  if (expectedVersion) assert.ok(await page.getByText('by Emmanuel suah', { exact: true }).isVisible());
  const marker = await page.request.get(`${site}version.json?check=${Date.now()}`);
  assert.ok(marker.ok());
  const version = await marker.json();
  assert.equal(version.app, 'cutbloom');
  assert.match(version.version, /^[a-f0-9]{24}$/);
  if (expectedVersion) assert.equal(version.version, expectedVersion);
  const source = await page.request.get(`${site}source.zip`);
  assert.ok(source.ok());
  const archive = unzipSync(new Uint8Array(await source.body()));
  assert.ok(archive['cutbloom/src/App.jsx'] && archive['cutbloom/LICENSE.md']);

  // Synthetic artwork ensures no personal image is sent to the production test.
  const input = new PNG({ width: 256, height: 256 });
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    let color = [250, 250, 250, 255];
    if ((x >= 30 && x < 55 && y >= 50 && y < 160) || (x >= 70 && x < 95 && y >= 50 && y < 160)) color = [0, 0, 0, 255];
    if (x >= 185 && x < 190 && y >= 40 && y < 45) color = [235, 190, 70, 255];
    if (x === 140 && y >= 80 && y < 145) color = [35, 35, 35, 255];
    input.data.set(color, (y * 256 + x) * 4);
  }
  await page.getByLabel('Choose an image', { exact: true }).setInputFiles({ name: 'synthetic-design.png', mimeType: 'image/png', buffer: PNG.sync.write(input) });
  await page.getByText('Background removed. Small design details were kept; check the result and refine if needed.').waitFor({ timeout: 60000 });
  const canvas = page.locator('.image-frame canvas');
  const alpha = (x, y) => canvas.evaluate((element, point) => element.getContext('2d').getImageData(point[0], point[1], 1, 1).data[3], [x, y]);
  assert.equal(await alpha(0, 0), 0);
  assert.equal(await alpha(40, 75), 255);
  assert.equal(await alpha(187, 42), 255, 'separate star remains');
  assert.equal(await alpha(140, 100), 255, 'fine strand remains');

  // On a main push, the marker above confirms this exact version is deployed.
  // A manual dispatch from another branch may be testing an older live site.
  if (expectedVersion) {
    const background = new PNG({ width: 8, height: 8 });
    for (let index = 0; index < background.data.length; index += 4) background.data.set([18, 132, 209, 255], index);
    await page.getByLabel('Choose a background image', { exact: true }).setInputFiles({ name: 'background.png', mimeType: 'image/png', buffer: PNG.sync.write(background) });
    await page.getByText('Background image added. It stays on this device.').waitFor();
    await page.getByLabel('Trim empty edges', { exact: true }).check();
    await page.getByLabel('Trim padding', { exact: true }).fill('0');
    const [designDownload] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download PNG' }).click()]);
    const design = PNG.sync.read(await readFile(await designDownload.path()));
    assert.equal(design.width, 160); assert.equal(design.height, 120);
    assert.deepEqual([...design.data.subarray((2 * 160 + 157) * 4, (2 * 160 + 157) * 4 + 4)], [235, 190, 70, 255]);
    await page.getByLabel('Trim empty edges', { exact: true }).uncheck();
    await page.getByRole('button', { name: 'Clear background image', exact: true }).click();
  }
  await page.getByLabel('Removal mode').selectOption('photo');
  await page.getByLabel('Choose an image', { exact: true }).setInputFiles(join(root, 'public', 'sample-photo.png'));
  await page.getByText('Background removed. Fine-tune the edges if you like.').waitFor({ timeout: 240000 });
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download PNG' }).click()]);
  const result = PNG.sync.read(await readFile(await download.path()));
  assert.equal(result.width, 1024); assert.equal(result.height, 1024); assert.equal(result.data[3], 0);
  assert.ok(result.data[(512 * 1024 + 512) * 4 + 3] > 240);
  assert.ok(requests.some((request) => request.url.startsWith('https://unpkg.com/icun-pin-birefnet-lite@1.0.0/')));
  assert.deepEqual(blocked, [], 'no photo or other data was sent to another service');
  assert.deepEqual(errors, []);
  console.log(`Published CutBloom version ${version.version}: real sample, design details, online model inference, PNG export and request policy passed.`);
} finally {
  await context.close();
  await browser.close();
}
