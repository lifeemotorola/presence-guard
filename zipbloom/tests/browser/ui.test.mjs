import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import AxeBuilder from '@axe-core/playwright';
import { browserOptions, testServer } from './helper.mjs';
import { rawZip, encryptedZip } from '../helpers.mjs';

async function accessible(page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  assert.deepEqual(results.violations.map(({ id, nodes }) => ({ id, nodes: nodes.map((node) => node.target) })), []);
}

test('browser workflow reads locally, blocks unsafe entries, saves folders, and handles passwords', { timeout: 120000 }, async () => {
  const { server, url } = await testServer(), browser = await chromium.launch(await browserOptions());
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
    await context.addInitScript(() => {
      window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('chosen', { create: true });
    });
    const page = await context.newPage(), errors = [], external = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('request', (request) => { if (!request.url().startsWith(url) && !request.url().startsWith('blob:') && !request.url().startsWith('data:')) external.push(request.url()); });
    await page.goto(url, { waitUntil: 'networkidle' });
    await accessible(page);
    await page.getByRole('button', { name: 'How it works' }).first().click();
    assert.equal(await page.getByRole('dialog').isVisible(), true); await accessible(page);
    await page.keyboard.press('Escape'); assert.equal(await page.getByRole('dialog').count(), 0);
    await page.getByRole('button', { name: 'Privacy and safety' }).first().click();
    assert.match(await page.getByRole('dialog').innerText(), /not uploaded/i);
    await page.getByRole('button', { name: 'Close dialog' }).click();

    const sample = rawZip([{ name: 'hello.txt', data: 'hello' }, { name: 'docs/note.txt', data: 'note' }, { name: 'empty/' }, { name: '../escape.txt', data: 'bad' }]);
    await page.locator('input[type=file]').setInputFiles({ name: 'sample.zip', mimeType: 'application/zip', buffer: sample });
    await page.getByRole('heading', { name: 'Inside your archive' }).waitFor();
    assert.match(await page.locator('.blocked-notice').innerText(), /1 item/);
    assert.equal(await page.getByRole('checkbox', { name: 'Select ../escape.txt' }).isDisabled(), true);
    await accessible(page);
    await page.getByLabel('Search archive contents').fill('note'); assert.equal(await page.locator('tbody tr').count(), 1);
    await page.getByLabel('Search archive contents').fill('');
    await page.getByRole('button', { name: /Browser downloads/ }).click();
    await page.getByRole('button', { name: 'Extract selected' }).click();
    await page.getByText('All unpacked!').waitFor();
    const saved = await page.evaluate(async () => {
      const chosen = await (await navigator.storage.getDirectory()).getDirectoryHandle('chosen');
      const names = []; for await (const [name] of chosen.entries()) names.push(name);
      const output = await chosen.getDirectoryHandle(names[0]);
      const text = async (directory, name) => (await (await directory.getFileHandle(name)).getFile()).text();
      return { names, hello: await text(output, 'hello.txt'), note: await text(await output.getDirectoryHandle('docs'), 'note.txt'), empty: (await output.getDirectoryHandle('empty')).kind };
    });
    assert.equal(saved.names.length, 1); assert.match(saved.names[0], /^sample - /); assert.equal(saved.hello, 'hello'); assert.equal(saved.note, 'note'); assert.equal(saved.empty, 'directory');

    const encrypted = await encryptedZip('secret.txt', 'local secret', 'known-password');
    await page.locator('input[type=file]').setInputFiles({ name: 'secret.zip', mimeType: 'application/zip', buffer: encrypted });
    await page.getByText('secret.zip').waitFor();
    await page.getByRole('button', { name: 'Use browser downloads instead' }).click();
    assert.equal(await page.getByRole('button', { name: 'Extract selected' }).isDisabled(), true);
    await page.getByLabel('ARCHIVE PASSWORD').fill('wrong'); await page.getByRole('button', { name: 'Extract selected' }).click();
    assert.match(await page.getByRole('alert').innerText(), /password.*incorrect/i);
    await page.getByLabel('ARCHIVE PASSWORD').fill('known-password');
    const downloadPromise = page.waitForEvent('download'); await page.getByRole('button', { name: 'Extract selected' }).click();
    const download = await downloadPromise; assert.equal(download.suggestedFilename(), 'secret.txt'); assert.equal(await readFile(await download.path(), 'utf8'), 'local secret');
    await page.getByText('All unpacked!').waitFor(); assert.equal(await page.getByLabel('ARCHIVE PASSWORD').inputValue(), '');
    assert.deepEqual(errors, []); assert.deepEqual(external, []);

    await page.setViewportSize({ width: 375, height: 812 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await accessible(page); assert.equal(await page.getByRole('button', { name: 'Extract selected' }).isVisible(), true);
    await page.getByRole('button', { name: 'Privacy and safety' }).click(); assert.equal(await page.getByRole('dialog').isVisible(), true);
    await context.close();
  } finally { await browser.close(); await server.close(); }
});
