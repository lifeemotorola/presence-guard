import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createReadStream, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative as relativePath, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { createBrotliDecompress } from 'node:zlib';
import { chromium as playwright } from 'playwright-core';
import AxeBuilder from '@axe-core/playwright';
import { PNG } from 'pngjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const website = resolve(root, '..', 'cutbloom-live');
const require = createRequire(import.meta.url);
const liveCdn = process.env.CUTBLOOM_TEST_LIVE_CDN === '1';

async function browserOptions() {
  if (process.env.CHROMIUM_PATH) return { executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'], headless: true };
  if (process.platform === 'linux') {
    const folder = join(tmpdir(), 'cutbloom-chromium-libs');
    if (!existsSync(join(folder, 'lib', 'libnss3.so'))) {
      await mkdir(folder, { recursive: true });
      const packageRoot = resolve(dirname(require.resolve('@sparticuz/chromium')), '../..');
      await pipeline(createReadStream(join(packageRoot, 'bin', 'al2023.tar.br')), createBrotliDecompress(), require('tar-fs').extract(folder));
    }
    process.env.LD_LIBRARY_PATH = [join(folder, 'lib'), process.env.LD_LIBRARY_PATH].filter(Boolean).join(':');
  }
  const { default: chromium } = await import('@sparticuz/chromium');
  return { executablePath: await chromium.executablePath(), args: chromium.args.filter((arg) => !['--disable-web-security', '--allow-running-insecure-content'].includes(arg)), headless: true };
}

test('the online editor verifies model files, protects photos, and offers updates without losing work', { timeout: 360000 }, async () => {
  const version = JSON.parse(await readFile(join(website, 'version.json'), 'utf8'));
  let currentVersion = version.version;
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json' };
  const server = createServer(async (request, response) => {
    try {
      const path = new URL(request.url, 'http://fixture.invalid').pathname;
      if (!path.startsWith('/cutbloom-live/')) { response.writeHead(404).end(); return; }
      const relative = decodeURIComponent(path.slice('/cutbloom-live/'.length)) || 'index.html';
      if (relative === 'version.json') {
        response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        response.end(JSON.stringify({ app: 'cutbloom', version: currentVersion }));
        return;
      }
      const file = resolve(website, relative);
      const within = relativePath(website, file);
      if (within.startsWith('..') || isAbsolute(within)) { response.writeHead(404).end(); return; }
      const info = await stat(file);
      if (!info.isFile()) { response.writeHead(404).end(); return; }
      const extension = relative.match(/\.[^.]+$/)?.[0] || '';
      response.writeHead(200, { 'content-type': types[extension] || 'application/octet-stream', 'content-length': info.size });
      createReadStream(file).pipe(response);
    } catch { response.writeHead(404).end(); }
  });
  await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done); });
  const url = `http://127.0.0.1:${server.address().port}/cutbloom-live/`;
  const browser = await playwright.launch(await browserOptions());
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  const requests = [], errors = [];
  page.on('request', (request) => requests.push({ url: request.url(), method: request.method(), body: request.postData() }));
  page.on('pageerror', (error) => errors.push(error.message));
  let corrupt = true;
  await context.route('https://unpkg.com/**', async (route) => {
    const target = new URL(route.request().url());
    const modelPrefix = '/icun-pin-birefnet-lite@1.0.0/';
    const imglyPrefix = '/@imgly/background-removal-data@1.4.5/dist/';
    let local;
    if (target.pathname.startsWith(modelPrefix)) local = join(root, 'node_modules/icun-pin-birefnet-lite', target.pathname.slice(modelPrefix.length));
    else if (target.pathname.startsWith(imglyPrefix)) local = join(root, 'node_modules/@imgly/background-removal-data/dist', target.pathname.slice(imglyPrefix.length));
    else { await route.abort(); return; }
    if (corrupt && target.pathname.endsWith('model_fp16.onnx.part-000.bin')) {
      corrupt = false;
      const bytes = await readFile(local);
      bytes[0] ^= 0xff;
      await route.fulfill({ body: bytes, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/octet-stream' } });
    } else if (liveCdn) await route.continue();
    else await route.fulfill({ path: local, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/octet-stream' } });
  });
  try {
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.getByText('Sample ready. Try the tools or upload your own image.').waitFor();
    assert.ok(await page.getByText('by Emmanuel suah', { exact: true }).isVisible());
    await page.getByLabel('Removal mode').selectOption('photo');
    await page.getByLabel('Choose an image', { exact: true }).setInputFiles(join(root, 'public', 'sample-photo.png'));
    await page.getByRole('alert').waitFor({ timeout: 120000 });
    assert.match(await page.getByRole('alert').innerText(), /could not finish/i, 'a changed model part must be rejected');
    await page.getByRole('button', { name: 'Remove background', exact: true }).click();
    await page.getByText('Background removed. Fine-tune the edges if you like.').waitFor({ timeout: 240000 });
    const background = new PNG({ width: 8, height: 8 });
    for (let index = 0; index < background.data.length; index += 4) background.data.set([20, 100, 180, 255], index);
    await page.getByLabel('Choose a background image', { exact: true }).setInputFiles({ name: 'background.png', mimeType: 'image/png', buffer: PNG.sync.write(background) });
    await page.getByText('Background image added. It stays on this device.').waitFor();
    assert.ok(await page.locator('.background-preview').isVisible());
    const [backgroundDownload] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download PNG' }).click()]);
    const withBackground = PNG.sync.read(await readFile(await backgroundDownload.path()));
    assert.deepEqual([...withBackground.data.subarray(0, 4)], [20, 100, 180, 255]);
    await page.getByRole('button', { name: 'Transparent', exact: true }).click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download PNG' }).click()]);
    const png = PNG.sync.read(await readFile(await download.path()));
    assert.equal(png.width, 1024); assert.equal(png.height, 1024); assert.equal(png.data[3], 0);
    assert.ok(png.data[(512 * 1024 + 512) * 4 + 3] > 240);
    assert.ok(requests.some((request) => request.url.startsWith('https://unpkg.com/icun-pin-birefnet-lite@1.0.0/')));
    assert.ok(requests.some((request) => request.url.startsWith('https://unpkg.com/@imgly/background-removal-data@1.4.5/dist/')));
    assert.ok(requests.every((request) => request.method === 'GET' && !request.body && (request.url.startsWith(url) || request.url.startsWith('https://unpkg.com/'))), 'all requests are static GETs; the photo is never uploaded');
    const cspBlocked = await page.evaluate(async () => {
      const violation = new Promise((resolve) => {
        document.addEventListener('securitypolicyviolation', (event) => resolve(event.violatedDirective), { once: true });
        setTimeout(() => resolve(''), 3000);
      });
      try { await fetch('https://example.invalid/'); } catch { /* Expected. */ }
      return violation;
    });
    assert.match(cspBlocked, /connect-src/, 'the hosted policy blocks unrelated network connections');

    currentVersion = version.version === 'ffffffffffffffffffffffff' ? 'eeeeeeeeeeeeeeeeeeeeeeee' : 'ffffffffffffffffffffffff';
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.getByText('A new CutBloom update is ready. Download your PNG before updating.').waitFor({ timeout: 30000 });
    const accessibility = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    assert.deepEqual(accessibility.violations.map((item) => item.id), []);
    const oldUrl = page.url();
    page.once('dialog', (dialog) => dialog.dismiss());
    await page.getByRole('button', { name: 'Open update' }).click();
    assert.equal(page.url(), oldUrl, 'dismissing the update leaves the current work intact');
    const pixel = await page.locator('.image-frame canvas').evaluate((canvas) => canvas.getContext('2d').getImageData(512, 512, 1, 1).data[3]);
    assert.ok(pixel > 240);
    page.once('dialog', (dialog) => dialog.accept());
    await Promise.all([page.waitForURL(/\?updated=\d+/), page.getByRole('button', { name: 'Open update' }).click()]);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});
