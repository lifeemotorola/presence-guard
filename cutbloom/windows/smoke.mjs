// Exercise the actual portable executable and its bundled AI model on Windows.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';
import { chromium } from 'playwright-core';
import { PNG } from 'pngjs';

const executable = resolve(process.argv[2] || 'out/CutBloom/CutBloom.exe');
const browserPaths = [
  process.env.CHROMIUM_PATH,
  join(process.env.PROGRAMFILES || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'),
  join(process.env['PROGRAMFILES(X86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe'),
].filter(Boolean);
const browserPath = browserPaths.find(existsSync);
if (!existsSync(executable)) throw new Error(`Missing executable: ${executable}`);
if (!browserPath) throw new Error('Set CHROMIUM_PATH to Chrome or Edge for the Windows smoke test.');
const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = unzipSync(new Uint8Array(await readFile(join(dirname(executable), 'SOURCE.zip'))));
assert.equal(Buffer.from(source['cutbloom/windows/main.go']).toString('utf8'), await readFile(join(sourceRoot, 'windows', 'main.go'), 'utf8'));
assert.ok(source['cutbloom/windows/package.mjs'] && source['cutbloom/LICENSE.md']);
const incomplete = await mkdtemp(join(tmpdir(), 'cutbloom-incomplete-'));
try {
  const copy = join(incomplete, 'CutBloom.exe');
  await copyFile(executable, copy);
  const result = spawnSync(copy, ['--no-browser'], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Extract the whole ZIP/i);
} finally { await rm(incomplete, { recursive: true, force: true }); }

function waitForAddress(child) {
  return new Promise((resolveAddress, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error(`Launcher did not start: ${output}`)), 30000);
    const fail = (error) => { clearTimeout(timer); reject(error); };
    child.once('error', fail);
    child.once('exit', (code) => fail(new Error(`Launcher exited (${code}): ${output}`)));
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => {
      output += data.toString();
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+\//);
      if (match) { clearTimeout(timer); resolveAddress(match[0]); }
    });
  });
}

function request(address, path, { method = 'GET', host } = {}) {
  const url = new URL(address);
  return new Promise((done, fail) => {
    const req = http.request({ hostname: url.hostname, port: url.port, path, method, headers: host ? { Host: host } : {} }, (response) => {
      response.resume();
      response.on('end', () => done({ status: response.statusCode, headers: response.headers }));
    });
    req.on('error', fail);
    req.end();
  });
}

const child = spawn(executable, ['--no-browser'], { cwd: dirname(executable), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
let browser;
try {
  const address = await waitForAddress(child);
  assert.equal((await request(address, '/')).status, 200);
  assert.equal((await request(address, '/', { method: 'POST' })).status, 405);
  assert.equal((await request(address, '/', { host: 'example.com' })).status, 403);
  assert.equal((await request(address, '/%2e%2e/README-WINDOWS.txt')).status, 404);
  assert.match((await request(address, '/')).headers['content-security-policy'], /connect-src 'self' blob:/);
  browser = await chromium.launch({ executablePath: browserPath, headless: true, args: ['--disable-background-networking', '--disable-component-update'] });
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 } });
  const unexpectedRequests = [];
  const errors = [];
  await context.route('**/*', (route) => {
    const target = route.request().url();
    if (!target.startsWith(address) && !target.startsWith('blob:')) { unexpectedRequests.push(target); return route.abort(); }
    return route.continue();
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(address, { waitUntil: 'networkidle' });
  await page.getByText('Sample ready. Try the tools or upload your own image.').waitFor({ timeout: 30000 });
  assert.ok(await page.getByText('by Emmanuel suah', { exact: true }).isVisible());
  assert.match(await page.locator('.helper-copy').innerText(), /model is included/i);
  await page.getByLabel('Choose an image', { exact: true }).setInputFiles(join(dirname(executable), 'app', 'sample-photo.png'));
  await page.waitForFunction(() => {
    const message = document.querySelector('.feedback');
    return !document.querySelector('.processing-overlay') && message && (message.classList.contains('error') || message.textContent.includes('Background removed.'));
  }, null, { timeout: 180000 });
  assert.match(await page.locator('.feedback').innerText(), /Background removed\./);
  const canvas = page.locator('.image-frame canvas');
  const alpha = (x, y) => canvas.evaluate((element, point) => element.getContext('2d').getImageData(point[0], point[1], 1, 1).data[3], [x, y]);
  assert.equal(await alpha(5, 5), 0);
  assert.ok(await alpha(512, 512) > 240);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download PNG' }).click()]);
  const png = PNG.sync.read(await readFile(await download.path()));
  assert.equal(png.width, 1024); assert.equal(png.height, 1024); assert.equal(png.data[3], 0);
  assert.deepEqual(unexpectedRequests, [], 'the packaged app should not request external services');
  assert.deepEqual(errors, []);
  const blocked = await page.evaluate(async () => {
    try { await fetch('https://example.invalid/'); return false; } catch { return true; }
  });
  assert.equal(blocked, true, 'the browser policy must block external fetches');
  console.log('Windows portable app: local launch, real inference, privacy policy and PNG export passed.');
} finally {
  await browser?.close();
  child.kill();
}
