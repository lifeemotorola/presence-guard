/* Tests for the browser-only KeyBloom preview. GPL-2.0-or-later. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const vm = require('node:vm');
const { createPreviewServer } = require('../scripts/preview.cjs');

test('preview serves the app and injects its simulated bridge without exposing other files', async () => {
  const server = createPreviewServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const root = await fetch(`${base}/`, { headers: { Host: '8787-preview.e2b.app' } });
    assert.equal(root.status, 200);
    assert.match(root.headers.get('content-type'), /text\/html/);
    const html = await root.text();
    assert.match(html, /connect-src 'none'/);
    assert.ok(html.indexOf('/__keybloom_preview__/bridge.js') < html.indexOf('src="ui.js"'));
    assert.match(html, /\/__keybloom_preview__\/banner.css/);
    assert.equal((await fetch(`${base}/__keybloom_preview__/bridge.js`)).status, 200);
    assert.equal((await fetch(`${base}/__keybloom_preview__/banner.css`)).status, 200);
    assert.equal((await fetch(`${base}/assets/icon.png`)).status, 200);
    assert.equal((await fetch(`${base}/desktop/license.cjs`)).status, 404);
    assert.equal((await fetch(`${base}/%2e%2e%2fREADME.md`)).status, 404);
    assert.equal((await fetch(`${base}/`, { method: 'POST' })).status, 405);
    const head = await fetch(`${base}/`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('preview licensing and updates are simulations and never launch an installer', async () => {
  const source = await readFile(path.join(__dirname, '..', 'scripts', 'preview-bridge.js'), 'utf8');
  const alerts = [], timers = [];
  const window = { alert: (message) => alerts.push(message) };
  const context = { window, document: { addEventListener() {} }, setTimeout(callback, ms) { if (ms === 15000) timers.push(callback); else callback(); } };
  vm.runInNewContext(source, context);
  const { license, updates } = window.keybloom;
  assert.equal((await license.state()).phase, 'trial');
  assert.equal(await license.allowPractice(), true);
  assert.equal((await license.activate('not-a-key')).notice, 'invalid_or_in_use');
  assert.equal((await license.activate('KB-11111111-11111111-11111111-11111111-11111111')).phase, 'licensed');
  assert.equal((await license.release()).phase, 'trial');
  assert.equal((await updates.check()).phase, 'available');
  assert.equal((await updates.download()).phase, 'downloaded');
  assert.equal((await updates.install()).phase, 'idle');
  assert.match(alerts[0], /no installer was downloaded or run/i);
  assert.equal(timers.length, 1);
});
