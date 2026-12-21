import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createReadStream, existsSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative as relativePath, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { createBrotliDecompress } from 'node:zlib';
import { createServer } from 'vite';
import { chromium as playwright } from 'playwright-core';
import AxeBuilder from '@axe-core/playwright';
import { unzipSync } from 'fflate';
import { PNG } from 'pngjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(import.meta.url);

async function browserOptions() {
  if (process.env.CHROMIUM_PATH) return { executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'], headless: true };
  // The serverless Chromium package includes the NSS libraries needed on lean Linux images.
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

async function alpha(page, x, y) {
  return page.locator('.image-frame canvas').evaluate((canvas, point) => canvas.getContext('2d').getImageData(point[0], point[1], 1, 1).data[3], [x, y]);
}

async function downloadPng(page) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download PNG' }).click()]);
  assert.match(download.suggestedFilename(), /-cutbloom\.png$/);
  return PNG.sync.read(await readFile(await download.path()));
}

async function assertAccessible(page) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  assert.deepEqual(violations.map((item) => ({ id: item.id, targets: item.nodes.map((node) => node.target) })), []);
}

async function startProductionFixture() {
  const dist = join(root, 'dist');
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json' };
  const server = createHttpServer(async (request, response) => {
    try {
      const path = new URL(request.url, 'http://fixture.invalid').pathname;
      if (!path.startsWith('/studio/')) { response.writeHead(404).end(); return; }
      const relative = decodeURIComponent(path.slice('/studio/'.length)) || 'index.html';
      const file = resolve(dist, relative);
      const within = relativePath(dist, file);
      if (within.startsWith('..') || isAbsolute(within)) { response.writeHead(404).end(); return; }
      const info = await stat(file);
      if (!info.isFile()) { response.writeHead(404).end(); return; }
      const extension = relative.match(/\.[^.]+$/)?.[0] || '';
      response.writeHead(200, { 'content-type': types[extension] || 'application/octet-stream', 'content-length': info.size });
      createReadStream(file).pipe(response);
    } catch { response.writeHead(404).end(); }
  });
  await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done); });
  return server;
}

test('studio edits, exports, and runs real local AI inference in a browser', { timeout: 600000 }, async (t) => {
  const server = await createServer({ configFile: join(root, 'vite.config.js'), server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
  await server.listen();
  const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
  const browser = await playwright.launch(await browserOptions());
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  const requests = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => requests.push({ method: request.method(), url: request.url() }));
  try {
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.getByText('Sample ready. Try the tools or upload your own image.').waitFor();

    await t.test('sample, comparison, brush history and zoom work', async () => {
      assert.equal(await page.title(), 'CutBloom — Background remover');
      assert.ok(await page.getByText('by Emmanuel suah', { exact: true }).isVisible());
      assert.equal(await alpha(page, 5, 5), 0);
      assert.ok(await alpha(page, 512, 512) > 240);
      await page.getByRole('button', { name: 'Original', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('.image-frame canvas').getContext('2d').getImageData(5, 5, 1, 1).data[3] === 255);
      await page.getByRole('button', { name: 'Cutout', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('.image-frame canvas').getContext('2d').getImageData(5, 5, 1, 1).data[3] === 0);
      const rect = await page.locator('.image-frame canvas').boundingBox();
      await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
      assert.ok(await alpha(page, 512, 512) < 10, 'erase should clear the painted pixel');
      await page.getByRole('button', { name: 'Undo', exact: true }).click();
      assert.ok(await alpha(page, 512, 512) > 240, 'undo should recover the mask');
      await page.getByRole('button', { name: 'Redo', exact: true }).click();
      assert.ok(await alpha(page, 512, 512) < 10, 'redo should reapply the stroke');
      await page.getByRole('button', { name: 'Restore', exact: true }).click();
      await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
      assert.ok(await alpha(page, 512, 512) > 240, 'restore should bring the subject back');
      await page.getByRole('button', { name: 'Erase', exact: true }).click();
      await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
      const replaceMessage = new Promise((done) => page.once('dialog', async (dialog) => { const message = dialog.message(); await dialog.dismiss(); done(message); }));
      await page.getByRole('button', { name: 'Use sample' }).click();
      assert.match(await replaceMessage, /brush edits will be lost/i);
      assert.ok(await alpha(page, 512, 512) < 10, 'cancelling replacement should keep edits');
      await page.getByRole('button', { name: 'Reset', exact: true }).click();
      assert.ok(await alpha(page, 512, 512) > 240, 'reset should recover the automatic mask');
      await page.locator('.image-frame canvas').focus();
      await page.keyboard.down('Space'); await page.keyboard.press('ArrowRight'); await page.keyboard.up('Space');
      assert.ok(await alpha(page, 512, 512) < 10, 'keyboard brush should paint');
      await page.keyboard.press('Control+z');
      assert.ok(await alpha(page, 512, 512) > 240, 'keyboard shortcut should undo');
      await page.keyboard.press('Control+Shift+z');
      assert.ok(await alpha(page, 512, 512) < 10, 'keyboard shortcut should redo');
      await page.getByRole('button', { name: 'Reset', exact: true }).click();
      assert.ok(await alpha(page, 512, 512) > 240);
      await page.getByRole('button', { name: 'Zoom in' }).click();
      assert.equal(await page.locator('.zoom-value').innerText(), '125%');
      await page.locator('.zoom-value').click();
      assert.equal(await page.locator('.zoom-value').innerText(), '100%');
    });

    await t.test('main workspace, help, and source download are accessible', async () => {
      await assertAccessible(page);
      await page.getByRole('button', { name: 'Help and privacy' }).click();
      assert.ok(await page.getByRole('dialog').evaluate((element) => element === document.activeElement));
      await assertAccessible(page);
      await page.keyboard.press('Shift+Tab');
      assert.ok(await page.getByRole('button', { name: 'Got it' }).evaluate((element) => element === document.activeElement));
      await page.keyboard.press('Tab');
      assert.ok(await page.getByRole('button', { name: 'Close help' }).evaluate((element) => element === document.activeElement));
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download source' }).click()]);
      assert.equal(download.suggestedFilename(), 'cutbloom-source.zip');
      const archive = unzipSync(new Uint8Array(await readFile(await download.path())));
      assert.ok(archive['cutbloom/src/App.jsx'] && archive['cutbloom/src/ai-remover.js'] && archive['cutbloom/LICENSE.md']);
      assert.equal(Buffer.from(archive['cutbloom/src/App.jsx']).toString('utf8'), await readFile(join(root, 'src', 'App.jsx'), 'utf8'));
      assert.ok(archive['cutbloom/public/licenses/NOTICE.txt'] && archive['cutbloom/package-lock.json']);
      assert.ok(!Object.keys(archive).some((name) => name.includes('/node_modules/')));
      await page.keyboard.press('Escape');
      assert.equal(await page.getByRole('dialog').count(), 0);
      assert.ok(await page.getByRole('button', { name: 'Help and privacy' }).evaluate((element) => element === document.activeElement));
    });

    await t.test('PNG export preserves transparency or includes a selected background', async () => {
      let png = await downloadPng(page);
      assert.equal(png.width, 1024); assert.equal(png.height, 1024);
      assert.equal(png.data[3], 0, 'transparent export corner');
      await page.getByRole('button', { name: 'White', exact: true }).click();
      png = await downloadPng(page);
      assert.deepEqual([...png.data.subarray(0, 4)], [255, 255, 255, 255]);
      await page.getByRole('button', { name: 'Transparent', exact: true }).click();

      const background = new PNG({ width: 16, height: 8 });
      for (let index = 0; index < background.data.length; index += 4) background.data.set([18, 132, 209, 255], index);
      await page.getByLabel('Choose a background image', { exact: true }).setInputFiles({ name: 'blue.png', mimeType: 'image/png', buffer: PNG.sync.write(background) });
      await page.getByText('Background image added. It stays on this device.').waitFor();
      assert.ok(await page.locator('.background-preview').isVisible());
      png = await downloadPng(page);
      assert.deepEqual([...png.data.subarray(0, 4)], [18, 132, 209, 255], 'the uploaded image appears behind the cutout');
      await page.getByRole('button', { name: 'Transparent', exact: true }).click();
      assert.equal(await page.locator('.background-preview').count(), 0);
      await page.getByRole('button', { name: 'Use background image', exact: true }).click();
      assert.ok(await page.locator('.background-preview').isVisible(), 'a previous background can be reused');
      await page.getByLabel('Choose a background image', { exact: true }).setInputFiles({ name: 'bad.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') });
      assert.match(await page.getByRole('alert').innerText(), /JPG, PNG, or WebP/);
      assert.ok(await page.locator('.background-preview').isVisible(), 'an invalid replacement does not discard the background');
      await page.getByRole('button', { name: 'Transparent', exact: true }).click();
    });

    await t.test('solid-background designs retain isolated stars and strands, with undoable tolerance', async () => {
      const png = new PNG({ width: 256, height: 256 });
      for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
        const offset = (y * 256 + x) * 4;
        let color = [250, 250, 250, 255];
        if ((x >= 30 && x < 55 && y >= 50 && y < 160) || (x >= 70 && x < 95 && y >= 50 && y < 160)) color = [0, 0, 0, 255];
        if (x >= 185 && x < 190 && y >= 40 && y < 45) color = [235, 190, 70, 255];
        if (x >= 170 && x < 175 && y >= 190 && y < 195) color = [235, 225, 210, 255];
        if (x === 140 && y >= 80 && y < 145) color = [35, 35, 35, 255];
        png.data.set(color, offset);
      }
      await page.getByLabel('Choose an image', { exact: true }).setInputFiles({ name: 'artwork.png', mimeType: 'image/png', buffer: PNG.sync.write(png) });
      await page.getByText('Background removed. Small design details were kept; check the result and refine if needed.').waitFor({ timeout: 30000 });
      assert.equal(await alpha(page, 5, 5), 0);
      assert.equal(await alpha(page, 40, 75), 255, 'black lettering remains');
      assert.equal(await alpha(page, 187, 42), 255, 'a separate gold star remains');
      assert.equal(await alpha(page, 140, 100), 255, 'a one-pixel feather strand remains');
      assert.equal(await alpha(page, 172, 192), 255, 'a pale gold detail remains');
      let exported = await downloadPng(page);
      assert.equal(exported.width, 256); assert.equal(exported.height, 256);
      assert.equal(exported.data[3], 0);
      assert.equal(exported.data[(42 * 256 + 187) * 4 + 3], 255);

      // Trim against the cutout, not the selected background. A distant star
      // and one-pixel strand must remain in the crop at the original size.
      await page.getByRole('button', { name: 'Use background image', exact: true }).click();
      await page.getByLabel('Trim empty edges', { exact: true }).check();
      await page.getByLabel('Trim padding', { exact: true }).fill('0');
      await assertAccessible(page);
      exported = await downloadPng(page);
      assert.equal(exported.width, 160); assert.equal(exported.height, 155);
      assert.deepEqual([...exported.data.subarray((2 * 160 + 157) * 4, (2 * 160 + 157) * 4 + 4)], [235, 190, 70, 255], 'the detached star survives trimming');
      assert.deepEqual([...exported.data.subarray((60 * 160 + 110) * 4, (60 * 160 + 110) * 4 + 4)], [35, 35, 35, 255], 'the fine strand survives trimming');
      await page.getByLabel('Export size', { exact: true }).selectOption('50');
      exported = await downloadPng(page);
      assert.equal(exported.width, 80); assert.equal(exported.height, 78);
      await page.getByLabel('Trim empty edges', { exact: true }).uncheck();
      await page.getByLabel('Export size', { exact: true }).selectOption('100');
      await page.getByRole('button', { name: 'Clear background image', exact: true }).click();
      assert.equal(await page.locator('.background-preview').count(), 0);
      assert.equal(await page.getByRole('button', { name: 'Transparent', exact: true }).getAttribute('aria-pressed'), 'true');
      assert.equal(await page.getByRole('button', { name: 'Use background image', exact: true }).count(), 0);

      await page.getByLabel('Removal mode').selectOption('graphic');
      await page.getByLabel('Background tolerance').fill('40');
      await page.getByRole('button', { name: 'Remove background', exact: true }).click();
      await page.getByText('Background removed. Small design details were kept; check the result and refine if needed.').waitFor();
      assert.equal(await alpha(page, 172, 192), 0, 'higher tolerance can remove a pale detail');
      await page.getByRole('button', { name: 'Undo', exact: true }).click();
      assert.equal(await alpha(page, 172, 192), 255, 'undo restores the previous mask and colors');
      await page.getByRole('button', { name: 'Redo', exact: true }).click();
      assert.equal(await alpha(page, 172, 192), 0);
      page.once('dialog', (dialog) => dialog.accept());
      await page.getByRole('button', { name: 'Use sample' }).click();
      await page.getByText('Sample ready. Try the tools or upload your own image.').waitFor();
      await page.getByLabel('Removal mode').selectOption('auto');
    });

    await t.test('trimming an empty cutout preserves its canvas and reports what happened', async () => {
      const blank = new PNG({ width: 32, height: 24 });
      await page.getByLabel('Choose an image', { exact: true }).setInputFiles({ name: 'blank.png', mimeType: 'image/png', buffer: PNG.sync.write(blank) });
      await page.getByText('This image already has a transparent background. You can refine it or choose another removal mode.').waitFor();
      await page.getByLabel('Trim empty edges', { exact: true }).check();
      const result = await downloadPng(page);
      assert.equal(result.width, 32); assert.equal(result.height, 24); assert.equal(result.data[3], 0);
      await page.getByText('Your cutout is empty, so the full canvas was exported.').waitFor();
      await page.getByLabel('Trim empty edges', { exact: true }).uncheck();
      await page.getByRole('button', { name: 'Use sample' }).click();
      await page.getByText('Sample ready. Try the tools or upload your own image.').waitFor();
    });

    await t.test('processing is accessible and a failed model download can be retried', async () => {
      let release;
      const gate = new Promise((done) => { release = done; });
      await page.route('**/ai-assets/**', async (route) => { await gate; await route.abort().catch(() => {}); });
      try {
        const request = page.waitForRequest('**/ai-assets/resources.json');
        await page.getByRole('button', { name: 'Remove background', exact: true }).click();
        await request;
        await page.getByRole('progressbar', { name: 'Background removal progress' }).waitFor();
        await assertAccessible(page);
        release();
        await page.getByRole('alert').waitFor({ timeout: 30000 });
        assert.match(await page.getByRole('alert').innerText(), /could not finish/i);
      } finally { release(); await page.unroute('**/ai-assets/**'); }
      await page.getByRole('button', { name: 'Remove background', exact: true }).click();
      await page.getByText('Background removed. Fine-tune the edges if you like.').waitFor({ timeout: 180000 });
      assert.equal(await alpha(page, 5, 5), 0);
    });

    await t.test('upload performs real inference without sending the photo to a server', async () => {
      await page.getByLabel('Choose an image', { exact: true }).setInputFiles(join(root, 'public', 'sample-photo.png'));
      await page.waitForFunction(() => {
        const message = document.querySelector('.feedback');
        return !document.querySelector('.processing-overlay') && message && (message.classList.contains('error') || message.textContent.includes('Background removed.'));
      }, null, { timeout: 180000 });
      const message = await page.locator('.feedback').innerText();
      assert.match(message, /Background removed\./);
      assert.equal(await alpha(page, 5, 5), 0);
      assert.ok(await alpha(page, 512, 512) > 240);
      assert.ok(requests.some((request) => request.url.includes('/ai-assets/')), 'the local model assets should be loaded');
      assert.ok(requests.every((request) => request.method === 'GET' && new URL(request.url).origin === new URL(url).origin), 'all network requests remain same-origin GETs');
    });

    await t.test('invalid files are rejected and the layout remains usable on mobile', async () => {
      await page.getByLabel('Choose an image', { exact: true }).setInputFiles({ name: 'bad.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') });
      assert.match(await page.getByRole('alert').innerText(), /JPG, PNG, or WebP/);
      await page.setViewportSize({ width: 390, height: 844 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
      assert.ok(await page.getByRole('button', { name: 'Upload', exact: true }).isVisible());
      assert.match(await page.locator('.intro h1').innerText(), /Make room for the magic/);
      await assertAccessible(page);
      await page.getByRole('button', { name: 'Help and privacy' }).click();
      assert.ok(await page.getByRole('dialog').isVisible());
      await assertAccessible(page);
      await page.keyboard.press('Escape');
      assert.equal(await page.getByRole('dialog').count(), 0);
    });
    await t.test('drag and drop handles a non-square image', async () => {
      const transfer = await page.evaluateHandle(async () => {
        const image = await createImageBitmap(await (await fetch('./sample-photo.png')).blob());
        const canvas = document.createElement('canvas');
        canvas.width = 800; canvas.height = 600;
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
        image.close();
        const blob = await new Promise((done) => canvas.toBlob(done, 'image/png'));
        const data = new DataTransfer();
        data.items.add(new File([blob], 'dropped-cat.png', { type: 'image/png' }));
        return data;
      });
      await page.locator('.app-shell').dispatchEvent('dragover', { dataTransfer: transfer });
      await page.getByText('Drop your image here').waitFor();
      await assertAccessible(page);
      await page.locator('.app-shell').dispatchEvent('drop', { dataTransfer: transfer });
      await page.getByText('Background removed. Fine-tune the edges if you like.').waitFor({ timeout: 180000 });
      assert.match(await page.locator('.file-info').innerText(), /dropped-cat\.png/);
      assert.equal(await alpha(page, 5, 5), 0);
      assert.ok(await alpha(page, 400, 300) > 240);
      const png = await downloadPng(page);
      assert.equal(png.width, 800); assert.equal(png.height, 600);
      assert.ok(requests.every((request) => request.method === 'GET' && new URL(request.url).origin === new URL(url).origin), 'drop processing must not upload the image');
      await transfer.dispose();
    });
    await t.test('production build works under a subdirectory with its local AI assets', async () => {
      const production = await startProductionFixture();
      try {
        const productionUrl = `http://127.0.0.1:${production.address().port}/studio/`;
        await page.setViewportSize({ width: 1200, height: 800 });
        // Exercise the non-SIMD WebAssembly fallback as well as subdirectory hosting.
        await page.addInitScript(() => {
          const validate = WebAssembly.validate.bind(WebAssembly);
          WebAssembly.validate = (bytes) => bytes.byteLength === 31 ? false : validate(bytes);
        });
        await page.goto(productionUrl, { waitUntil: 'networkidle' });
        await page.getByText('Sample ready. Try the tools or upload your own image.').waitFor();
        const sourceResponse = await page.request.get(`${productionUrl}source.zip`);
        assert.ok(sourceResponse.ok());
        const source = unzipSync(new Uint8Array(await sourceResponse.body()));
        assert.ok(source['cutbloom/src/App.jsx'] && source['cutbloom/public/licenses/NOTICE.txt']);
        assert.equal(Buffer.from(source['cutbloom/src/App.jsx']).toString('utf8'), await readFile(join(root, 'src', 'App.jsx'), 'utf8'));
        const notice = await page.request.get(`${productionUrl}licenses/NOTICE.txt`);
        assert.ok(notice.ok());
        await page.route('**/ai-assets/resources.json', (route) => route.abort());
        try {
          await page.getByLabel('Choose an image', { exact: true }).setInputFiles(join(root, 'public', 'sample-photo.png'));
          await page.getByRole('alert').waitFor({ timeout: 30000 });
          assert.match(await page.getByRole('alert').innerText(), /select Remove background to retry/i);
          assert.equal(await alpha(page, 5, 5), 255, 'the original remains available after failure');
        } finally { await page.unroute('**/ai-assets/resources.json'); }
        await page.getByRole('button', { name: 'Remove background', exact: true }).click();
        await page.waitForFunction(() => {
          const message = document.querySelector('.feedback');
          return !document.querySelector('.processing-overlay') && message && (message.classList.contains('error') || message.textContent.includes('Background removed.'));
        }, null, { timeout: 300000 });
        assert.match(await page.locator('.feedback').innerText(), /Background removed\./);
        assert.equal(await alpha(page, 5, 5), 0);
        assert.ok(await alpha(page, 512, 512) > 240);
        assert.ok(requests.some((request) => request.url.startsWith(`${productionUrl}ai-assets/`)), 'production model assets should resolve under the subdirectory');
        const resources = JSON.parse(await readFile(join(root, 'node_modules', '@imgly', 'background-removal-data', 'dist', 'resources.json'), 'utf8'));
        assert.ok(resources['/onnxruntime-web/ort-wasm.wasm'].chunks.every(({ hash }) => requests.some((request) => request.url === `${productionUrl}ai-assets/${hash}`)), 'non-SIMD WASM should be loaded');
      } finally {
        // Chrome can keep model-download sockets open after navigation. Do not
        // hang the whole suite while waiting for those idle/aborted connections.
        await new Promise((done) => { production.close(done); production.closeAllConnections(); });
      }
    });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await server.close();
  }
});
