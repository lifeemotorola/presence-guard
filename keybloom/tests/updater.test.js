/* KeyBloom update flow tests. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { prepareUpdate } = require('../scripts/prepare-update.cjs');
const { UpdateController, FEED_URL, compareVersions, validateUpdateInfo, allowedUpdateRequest, MAX_INSTALLER_SIZE } = require('../desktop/updater.cjs');
const { GenericProvider } = require('electron-updater/out/providers/GenericProvider.js');

const sha512 = Buffer.alloc(64, 7).toString('base64');
const info = (version = '0.6.0') => ({ version, files: [{ url: `KeyBloom-Setup-${version}.exe`, sha512, size: 123456 }], path: `KeyBloom-Setup-${version}.exe`, sha512 });
class FakeUpdater extends EventEmitter {
  constructor() { super(); this.calls = []; this.result = { isUpdateAvailable: true, updateInfo: info() }; }
  setFeedURL(value) { this.feed = value; }
  async checkForUpdates() { this.calls.push('check'); if (this.failure) throw new Error('offline'); return this.result; }
  async downloadUpdate() { this.calls.push('download'); this.emit('download-progress', { percent: 42.9 }); if (this.failure) throw new Error('bad checksum'); }
  quitAndInstall(...args) { this.calls.push(['install', ...args]); }
}

test('versions, payloads and redirects are constrained to the fixed release', () => {
  assert.equal(compareVersions('0.10.0', '0.9.99'), 1);
  assert.equal(compareVersions('1.0.0', '1.0.0'), 0);
  assert.throws(() => compareVersions('1.0.0-beta', '1.0.0'));
  assert.deepEqual(validateUpdateInfo(info(), '0.5.0'), { version: '0.6.0', size: 123456 });
  const bad = [
    info('0.4.0'), info('0.5.0'), info('01.2.3'), info('1.0.0-beta'),
    { ...info(), files: [{ ...info().files[0], url: 'https://evil.example/setup.exe' }] },
    { ...info(), files: [{ ...info().files[0], url: '../setup.exe' }] },
    { ...info(), files: [{ ...info().files[0], sha512: 'a'.repeat(88) }] },
    { ...info(), files: [{ ...info().files[0], size: MAX_INSTALLER_SIZE + 1 }] },
    { ...info(), files: [] }, { ...info(), packages: { x64: {} } },
    { ...info(), path: 'other.exe' }, { ...info(), sha512: Buffer.alloc(64, 8).toString('base64') },
  ];
  for (const item of bad) assert.throws(() => validateUpdateInfo(item, '0.5.0'));
  for (const url of [`${FEED_URL}keybloom.yml?noCache=1`, `${FEED_URL}KeyBloom-Setup-0.6.0.exe`, `${FEED_URL}KeyBloom-Setup-0.5.0.exe.blockmap`, 'https://release-assets.githubusercontent.com/example?token=x']) assert.equal(allowedUpdateRequest(url), true, url);
  for (const url of ['http://github.com/x', 'https://github.com/other/repo/releases/download/creator-downloads/keybloom.yml', `${FEED_URL}../evil.exe`, `${FEED_URL}other.exe`, 'https://release-assets.githubusercontent.com.evil.example/x', 'https://user@github.com/x', 'file:///setup.exe']) assert.equal(allowedUpdateRequest(url), false, url);
});

test('checks, user-approved download and install are distinct; no automatic install on exit', async () => {
  const updater = new FakeUpdater();
  const seen = [];
  const controller = new UpdateController({ updater, currentVersion: '0.5.0', supported: true, notify: (value) => seen.push(value) });
  assert.equal(updater.autoDownload, false);
  assert.equal(updater.autoInstallOnAppQuit, false);
  assert.equal(updater.allowDowngrade, false);
  assert.equal(updater.disableWebInstaller, true);
  assert.deepEqual(updater.feed, { provider: 'generic', url: FEED_URL, channel: 'keybloom', useMultipleRangeRequest: false });
  assert.deepEqual(updater.calls, [], 'constructing an updater makes no network request');
  assert.equal((await controller.check()).phase, 'available');
  assert.deepEqual(updater.calls, ['check']);
  assert.equal((await controller.download()).phase, 'downloaded');
  assert.ok(seen.some((state) => state.phase === 'downloading' && state.percent === 42));
  assert.equal((await controller.check()).phase, 'downloaded', 'a staged update is not discarded by a second check');
  assert.equal(controller.install().phase, 'installing');
  assert.deepEqual(updater.calls, ['check', 'download', ['install', false, true]]);
  updater.emit('error', new Error('installer failed to start'));
  assert.equal(controller.snapshot().phase, 'error');
});

test('offline, invalid and checksum failures are safe and retryable', async () => {
  const updater = new FakeUpdater();
  const controller = new UpdateController({ updater, currentVersion: '0.5.0', supported: true });
  assert.throws(() => controller.install(), /No update/);
  updater.failure = true;
  assert.equal((await controller.check()).phase, 'error');
  updater.failure = false;
  updater.result = { isUpdateAvailable: true, updateInfo: { ...info(), path: 'other.exe' } };
  assert.equal((await controller.check()).phase, 'error');
  assert.deepEqual(updater.calls, ['check', 'check']);
  updater.result = { isUpdateAvailable: false, updateInfo: info('0.5.0') };
  assert.equal((await controller.check()).phase, 'current');
  updater.result = { isUpdateAvailable: true, updateInfo: info() };
  await controller.check();
  updater.failure = true;
  assert.equal((await controller.download()).phase, 'error');
  assert.throws(() => controller.install(), /No update/);
  updater.failure = false;
  assert.equal((await controller.check()).phase, 'available');
});

test('automatic checks default on, persistence failures do not change preference, portable is unsupported', async () => {
  const updater = new FakeUpdater(), values = [];
  const controller = new UpdateController({ updater, currentVersion: '0.5.0', supported: true, savePreference: async (value) => { values.push(value); if (!value) throw new Error('disk full'); } });
  assert.equal(controller.snapshot().autoCheck, true);
  assert.equal((await controller.setAutoCheck(true)).autoCheck, true);
  await assert.rejects(controller.setAutoCheck(false), /disk full/);
  assert.equal(controller.snapshot().autoCheck, true);
  await assert.rejects(controller.setAutoCheck('true'), /unavailable/);
  assert.deepEqual(values, [true, false]);
  const portable = new UpdateController({ updater, currentVersion: '0.5.0', supported: false, autoCheck: true });
  assert.equal(portable.snapshot().phase, 'unsupported');
  assert.equal(portable.snapshot().autoCheck, false);
  await portable.check(); await portable.download();
  await assert.rejects(portable.setAutoCheck(true));
  assert.deepEqual(updater.calls, []);
});

test('electron-updater resolves the generated channel and installer from the fixed feed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'keybloom-updater-feed-'));
  try {
    const name = 'KeyBloom-Setup-0.6.0.exe';
    await writeFile(join(dir, name), 'test installer');
    await writeFile(join(dir, `${name}.blockmap`), 'test blockmap');
    const manifest = await prepareUpdate(dir, '0.6.0');
    const yaml = await readFile(join(dir, 'keybloom.yml'), 'utf8');
    const provider = new GenericProvider(
      { provider: 'generic', url: FEED_URL, channel: 'keybloom', useMultipleRangeRequest: false },
      { channel: null, isAddNoCacheQuery: false },
      { platform: 'win32', executor: {}, isUseMultipleRangeRequest: false },
    );
    let requested;
    provider.httpRequest = async (url) => { requested = url.href; return yaml; };
    const parsed = await provider.getLatestVersion();
    assert.equal(requested, `${FEED_URL}keybloom.yml`);
    assert.deepEqual(validateUpdateInfo(parsed, '0.5.0'), { version: '0.6.0', size: manifest.setup.size });
    const files = provider.resolveFiles(parsed);
    assert.equal(files.length, 1);
    assert.equal(files[0].url.href, `${FEED_URL}${name}`);
    assert.equal(files[0].info.sha512, manifest.setup.sha512);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('scheduled background checks respect the preference and never download or install', async () => {
  const { startUpdateChecks } = require('../desktop/updater.cjs');
  const updater = new FakeUpdater();
  const controller = new UpdateController({ updater, currentVersion: '0.5.0', supported: true });
  let first, repeat, stopped = 0;
  const cancel = startUpdateChecks(controller, {
    setDelay: (fn, ms) => { assert.equal(ms, 15000); first = fn; return 1; },
    setRepeat: (fn, ms) => { assert.equal(ms, 4 * 60 * 60 * 1000); repeat = fn; return 2; },
    clearDelay: () => { stopped++; }, clearRepeat: () => { stopped++; },
  });
  first(); await new Promise(setImmediate);
  assert.deepEqual(updater.calls, ['check']);
  await controller.setAutoCheck(false); repeat(); await new Promise(setImmediate);
  assert.deepEqual(updater.calls, ['check']);
  await controller.setAutoCheck(true); repeat(); await new Promise(setImmediate);
  assert.deepEqual(updater.calls, ['check', 'check']);
  cancel(); assert.equal(stopped, 2);
});
