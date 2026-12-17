/* KeyBloom renderer and online-flow tests. GPL-2.0-or-later. */
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { runScenarios, runAdvancedScenarios, runLayoutScenarios, runCourseScenarios, runNarrowPreviewScenarios, runStoryImportScenarios } = require('./browser-scenarios.cjs');

const trial = { phase: 'trial', allowed: true, busy: false, registered: false, persistent: false, trialExpiresAt: '2030-01-31T00:00:00.000Z', notice: null };
const unsupported = { phase: 'unsupported', supported: false, autoCheck: false, currentVersion: '1.4.0', version: null, percent: null };
const supported = { phase: 'idle', supported: true, autoCheck: true, currentVersion: '1.4.0', version: null, percent: null };
async function open(browser, license = trial, updates = unsupported) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.addInitScript(({ firstLicense, firstUpdates }) => {
    let license = firstLicense, updates = firstUpdates;
    const licenseListeners = [], updateListeners = [];
    const calls = [];
    const publishLicense = (patch) => { license = { ...license, ...patch }; licenseListeners.forEach((fn) => fn({ ...license })); };
    const publishUpdates = (patch) => { updates = { ...updates, ...patch }; updateListeners.forEach((fn) => fn({ ...updates })); };
    window.__kbTest = { calls, publishLicense, publishUpdates };
    window.keybloom = {
      license: {
        state: async () => ({ ...license }), check: async () => { calls.push('license-check'); return { ...license }; },
        activate: async (key) => {
          calls.push('activate');
          if (!key.startsWith('KB-1234')) publishLicense({ notice: 'invalid_or_in_use' });
          else publishLicense({ phase: 'licensed', allowed: true, registered: true, persistent: true, notice: 'activated' });
          return { ...license };
        },
        release: async () => { calls.push('release'); publishLicense({ phase: 'trial_expired', allowed: false, registered: false, persistent: false, notice: 'released' }); return { ...license }; },
        useTrial: async () => { calls.push('trial'); publishLicense({ phase: 'trial_expired', allowed: false, registered: false, notice: null }); return { ...license }; },
        allowPractice: async () => license.allowed,
        onChange: (callback) => { licenseListeners.push(callback); },
      },
      updates: {
        state: async () => ({ ...updates }), check: async () => { calls.push('check'); publishUpdates({ phase: 'available', version: '1.5.0', size: 12345 }); return { ...updates }; },
        download: async () => { calls.push('download'); publishUpdates({ phase: 'downloaded', percent: 100 }); return { ...updates }; },
        install: async () => { calls.push('install'); publishUpdates({ phase: 'installing' }); return { ...updates }; },
        setAutoCheck: async (enabled) => { calls.push(`auto:${enabled}`); publishUpdates({ autoCheck: enabled }); return { ...updates }; },
        onChange: (callback) => { updateListeners.push(callback); },
      },
    };
  }, { firstLicense: license, firstUpdates: updates });
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'app', 'index.html')).href);
  return page;
}
async function licensing(browser) {
  const page = await open(browser, { ...trial, phase: 'unconfigured', allowed: false });
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.getByRole('heading', { name: 'License service not configured.' }).waitFor();
    assert.equal(await page.locator('#app-shell').evaluate((element) => element.inert), true);
    assert.equal(await page.locator('#license-gate').isVisible(), true);
    await page.evaluate(() => window.__kbTest.publishLicense({ phase: 'trial_expired', allowed: false }));
    await page.getByRole('heading', { name: 'Your trial has ended.' }).waitFor();
    await page.locator('#license-gate-key').fill('not-a-key');
    await page.getByRole('button', { name: 'Activate key' }).click();
    assert.match(await page.locator('#license-gate').innerText(), /invalid, revoked, or already active/i);
    await page.locator('#license-gate-key').fill('KB-1234ABCD-AABBCCDD-ABCDEF12-10203040-FACEB00C');
    await page.getByRole('button', { name: 'Activate key' }).click();
    await page.getByRole('heading', { name: 'Good to see you.' }).waitFor();
    assert.equal(await page.locator('#license-gate').isVisible(), false);
    assert.equal(await page.locator('#app-shell').evaluate((element) => element.inert), false);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    assert.match(await page.locator('#license-settings').innerText(), /Licensed on this computer/);
    assert.doesNotMatch(await page.evaluate(() => JSON.stringify(localStorage)), /1234ABCD/);
    await page.getByRole('button', { name: 'Release license', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    assert.ok(!(await page.evaluate(() => window.__kbTest.calls)).includes('release'));
    await page.getByRole('button', { name: 'Release license', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Release license' }).click();
    await page.getByRole('heading', { name: 'Your trial has ended.' }).waitFor();
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}
async function expiryDuringPractice(browser) {
  const page = await open(browser);
  try {
    await page.getByRole('button', { name: 'Lessons', exact: true }).click();
    await page.getByRole('button', { name: 'Start: Find your anchors' }).click();
    const input = page.locator('#typing-input');
    await input.pressSequentially('f');
    await page.evaluate(() => window.__kbTest.publishLicense({ phase: 'trial_expired', allowed: false }));
    assert.equal(await page.locator('#license-gate').isVisible(), false, 'expiry must not interrupt an active practice');
    assert.equal(await input.inputValue(), 'f');
    assert.equal(await page.locator('#trial-pending').isVisible(), true);
    const target = (await page.locator('#target-accessible').textContent()).replace('Practice text: ', '');
    await input.fill(target);
    await page.getByRole('heading', { name: 'Your trial has ended.' }).waitFor();
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('keybloom.progress.v1')));
    assert.equal(saved.records.length, 1, 'finished work is saved before the gate appears');
    await page.locator('#license-gate-key').fill('KB-1234ABCD-AABBCCDD-ABCDEF12-10203040-FACEB00C');
    await page.getByRole('button', { name: 'Activate key' }).click();
    await page.getByRole('heading', { name: 'A little better, already.' }).waitFor();
  } finally { await page.close(); }
}
async function updateApproval(browser) {
  const page = await open(browser, trial, supported);
  try {
    await page.getByRole('button', { name: 'Lessons', exact: true }).click();
    await page.getByRole('button', { name: 'Start: Find your anchors' }).click();
    const input = page.locator('#typing-input');
    await input.pressSequentially('f');
    await page.evaluate(() => window.__kbTest.publishUpdates({ phase: 'available', version: '1.5.0', size: 12345 }));
    assert.equal(await input.inputValue(), 'f');
    assert.equal(await page.locator('#confirm-dialog').isVisible(), false, 'background checks do not open modal dialogs');
    assert.deepEqual(await page.evaluate(() => window.__kbTest.calls), [], 'background discovery never downloads');
    await page.getByRole('button', { name: 'Update available · View' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    assert.equal(await input.inputValue(), 'f');
    await page.getByRole('button', { name: 'Update available · View' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Leave practice' }).click();
    await page.getByRole('heading', { name: 'Software updates' }).waitFor();
    assert.equal(await page.locator('#update-auto').isChecked(), true);
    await page.locator('#update-auto').uncheck();
    assert.equal(await page.locator('#update-auto').isChecked(), false);
    await page.getByRole('button', { name: 'Download update' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    assert.ok(!(await page.evaluate(() => window.__kbTest.calls)).includes('download'));
    await page.getByRole('button', { name: 'Download update' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Download', exact: true }).click();
    await page.getByRole('button', { name: 'Restart & install' }).waitFor();
    await page.getByRole('button', { name: 'Restart & install' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    assert.ok(!(await page.evaluate(() => window.__kbTest.calls)).includes('install'));
    await page.getByRole('button', { name: 'Restart & install' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Restart & install' }).click();
    assert.deepEqual(await page.evaluate(() => window.__kbTest.calls), ['auto:false', 'download', 'install']);
  } finally { await page.close(); }
}
(async () => {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] });
  try {
    await licensing(browser); await expiryDuringPractice(browser); await updateApproval(browser);
    const page = await open(browser);
    try {
      await runScenarios(page); await runAdvancedScenarios(page); await runLayoutScenarios(page);
      await runCourseScenarios(page); await runNarrowPreviewScenarios(page); await runStoryImportScenarios(page);
    } finally { await page.close(); }
    console.log('Browser: licensing, expiry without interrupting practice, update consent, and existing course scenarios passed.');
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
