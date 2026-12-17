/* KeyBloom Windows smoke test. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright');
const { runScenarios, runAdvancedScenarios, runLayoutScenarios, runCourseScenarios, runNarrowPreviewScenarios, runStoryImportScenarios } = require('./browser-scenarios.cjs');

async function useTestTrial(desktop) {
  // The packaged host, preload and renderer remain real. Only the license
  // transport and deterministic machine ID are replaced through the main
  // debugger, so CI never needs a production license service or key.
  await desktop.evaluate(async () => {
    const license = globalThis.__keybloomTestLicense;
    if (!license) throw new Error('Test license controller is unavailable.');
    license.origin = 'https://keybloom-ci.example.workers.dev';
    license.getDeviceId = async () => 'a'.repeat(64);
    license.transport = async (_origin, action) => {
      if (action !== 'status') throw new Error('Unexpected test operation.');
      const now = Date.now();
      return { status: 'trial', server_time: new Date(now).toISOString(), trial_expires_at: new Date(now + 29 * 86400000).toISOString() };
    };
    await license.init();
  });
}

(async () => {
  const exe = path.resolve(process.env.KEYBLOOM_EXE || path.join(__dirname, '..', 'out', 'KeyBloom-win32-x64', 'KeyBloom.exe'));
  if (!fs.existsSync(exe)) throw new Error(`Packaged application is missing: ${exe}`);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'keybloom-test-'));
  const env = { ...process.env, KEYBLOOM_TEST_DATA_DIR: dataDir };
  const movedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'keybloom-moved-'));
  let desktop;
  try {
    desktop = await electron.launch({ executablePath: exe, env, timeout: 60000 });
    const page = await desktop.firstWindow({ timeout: 60000 });
    await page.waitForLoadState('domcontentloaded');
    await useTestTrial(desktop);
    assert.deepEqual(await page.evaluate(() => ({ require: typeof window.require, process: typeof window.process })),
      { require: 'undefined', process: 'undefined' }, 'renderer must not expose Node');
    assert.equal(await page.evaluate(async () => {
      try { await fetch('https://example.com/'); return false; } catch { return true; }
    }), true, 'renderer network must be blocked');
    await runScenarios(page, { screenshot: process.env.KEYBLOOM_SCREENSHOT });
    await runAdvancedScenarios(page, { screenshot: process.env.KEYBLOOM_FEATURE_SCREENSHOT });
    await runLayoutScenarios(page);
    await runCourseScenarios(page, { screenshot: process.env.KEYBLOOM_COURSE_SCREENSHOT });
    await runNarrowPreviewScenarios(page);
    await runStoryImportScenarios(page, { storyScreenshot: process.env.KEYBLOOM_STORY_SCREENSHOT, fileScreenshot: process.env.KEYBLOOM_FILE_SCREENSHOT });
    // Preserve all course completion IDs across an actual quit and move.
    await page.evaluate(() => {
      const key = 'keybloom.progress.v1';
      const data = JSON.parse(localStorage.getItem(key));
      data.completedLessons = window.KeyBloomContent.lessons.map((item) => item.id);
      localStorage.setItem(key, JSON.stringify(data));
    });
    await desktop.close();
    desktop = null;
    // Upgrades are often extracted to a new folder; verify that changing the
    // executable path does not strand the user's existing profile.
    fs.cpSync(path.dirname(exe), movedDir, { recursive: true });
    desktop = await electron.launch({ executablePath: path.join(movedDir, path.basename(exe)), env, timeout: 60000 });
    const reopened = await desktop.firstWindow({ timeout: 60000 });
    await useTestTrial(desktop);
    await reopened.getByRole('heading', { name: 'Good to see you.' }).waitFor();
    const data = await reopened.evaluate(() => JSON.parse(localStorage.getItem('keybloom.progress.v1')));
    assert.equal(data.records.length, 10, 'saved progress must survive quitting and restarting the packaged app');
    assert.deepEqual(data.records.map((row) => row.kind), ['test', 'sprint', 'lesson', 'focus', 'custom', 'test', 'test', 'import', 'import', 'story']);
    assert.deepEqual(data.records[4].keyStats, {}, 'custom passage letter counts must not be saved');
    assert.deepEqual(data.records[7].keyStats, {}, 'imported-file letter counts must not be saved');
    assert.deepEqual(data.records[8].keyStats, {}, 'long imported-file letter counts must not be saved');
    assert.equal(data.settings.practiceSize, 'extra-large');
    assert.equal(data.completedLessons.length, 500, 'all course completions must survive a moved-folder restart');
    assert.match(await reopened.locator('.stat-card').filter({ hasText: 'Lessons practiced' }).textContent(), /500\s*\/ 500/);
    assert.equal(await reopened.getByRole('button', { name: /Review the course/ }).count(), 1);
    assert.ok(!JSON.stringify(data).includes('A <script> grows.'), 'custom passage must not persist across restarts');
    assert.ok(!JSON.stringify(data).includes('private-file-unique.TXT'), 'file name must not persist across restarts');
    assert.ok(!JSON.stringify(data).includes('A confidential fragment: fresh snow.'), 'file contents must not persist across restarts');
    console.log('Packaged Windows app: 500 practices, 80 stories, private file import, security, moved-folder restart, and progress passed.');
  } finally {
    if (desktop) await desktop.close().catch(() => {});
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    fs.rmSync(movedDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
