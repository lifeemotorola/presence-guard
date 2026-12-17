/* KeyBloom update coordinator. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
'use strict';

// The renderer cannot select a feed or an executable. Releases are published by
// the repository's trusted main-branch workflow, over HTTPS. These builds are
// currently unsigned; the SHA-512 check detects corruption, not a malicious
// publisher or a compromised release account.
const FEED_URL = 'https://github.com/lifeemotorola/presence-guard/releases/download/creator-downloads/';
const MAX_INSTALLER_SIZE = 1024 * 1024 * 1024;
const VERSION = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;

function compareVersions(a, b) {
  if (!VERSION.test(a) || !VERSION.test(b)) throw new Error('Invalid stable version.');
  const left = a.split('.').map(Number), right = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1;
  return 0;
}

function validSha512(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(value)) return false;
  const bytes = Buffer.from(value, 'base64');
  return bytes.length === 64 && bytes.toString('base64') === value;
}

function validateUpdateInfo(info, currentVersion) {
  if (!info || typeof info !== 'object' || !VERSION.test(info.version || '') || compareVersions(info.version, currentVersion) <= 0) {
    throw new Error('Invalid update version.');
  }
  // Exactly one full installer on the fixed feed. In particular, do not accept
  // absolute URLs, path traversal, additional files, or NSIS web packages.
  const expected = `KeyBloom-Setup-${info.version}.exe`;
  if (!Array.isArray(info.files) || info.files.length !== 1 || info.packages != null) throw new Error('Invalid update files.');
  const file = info.files[0];
  if (!file || file.url !== expected || !validSha512(file.sha512) || !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > MAX_INSTALLER_SIZE ||
      (info.path != null && info.path !== expected) || (info.sha512 != null && info.sha512 !== file.sha512)) {
    throw new Error('Invalid update installer.');
  }
  return { version: info.version, size: file.size };
}

function allowedUpdateRequest(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return false;
    if (url.hostname === 'github.com') {
      const prefix = '/lifeemotorola/presence-guard/releases/download/creator-downloads/';
      if (!url.pathname.startsWith(prefix)) return false;
      const file = url.pathname.slice(prefix.length);
      return file === 'keybloom.yml' || /^KeyBloom-Setup-(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.exe(?:\.blockmap)?$/.test(file);
    }
    // GitHub redirects public release assets to short-lived storage URLs.
    return url.hostname === 'release-assets.githubusercontent.com' || url.hostname === 'objects.githubusercontent.com';
  } catch { return false; }
}

class UpdateController {
  constructor({ updater = null, currentVersion, supported, autoCheck = true, savePreference = async () => {}, notify = () => {} }) {
    this.updater = updater;
    this.savePreference = savePreference;
    this.notify = notify;
    this.busyPreference = false;
    this.state = {
      supported: Boolean(supported && updater), currentVersion, autoCheck: Boolean(supported && updater && autoCheck),
      phase: supported && updater ? 'idle' : 'unsupported', version: null, size: null, percent: null,
    };
    if (!this.state.supported) return;
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.autoRunAppAfterInstall = true;
    updater.allowDowngrade = false;
    updater.allowPrerelease = false;
    updater.disableWebInstaller = true;
    updater.setFeedURL({ provider: 'generic', url: FEED_URL, channel: 'keybloom', useMultipleRangeRequest: false });
    updater.on('download-progress', ({ percent }) => {
      if (this.state.phase !== 'downloading' || !Number.isFinite(percent)) return;
      const rounded = Math.max(0, Math.min(100, Math.floor(percent)));
      if (rounded !== this.state.percent) this.update({ percent: rounded });
    });
    // A listener is mandatory for EventEmitter's error event. During checks and
    // downloads the rejected promise below handles the error. Installer launch
    // can also fail asynchronously after quitAndInstall was requested.
    updater.on('error', () => { if (this.state.phase === 'installing') this.update({ phase: 'error', percent: null }); });
  }
  snapshot() { return { ...this.state }; }
  update(changes) { Object.assign(this.state, changes); this.notify(this.snapshot()); }
  async setAutoCheck(enabled) {
    if (!this.state.supported || typeof enabled !== 'boolean' || this.busyPreference) throw new Error('Update preference is unavailable.');
    this.busyPreference = true;
    try { await this.savePreference(enabled); this.update({ autoCheck: enabled }); }
    finally { this.busyPreference = false; }
    return this.snapshot();
  }
  async check() {
    if (!this.state.supported || ['checking', 'downloading', 'downloaded', 'installing'].includes(this.state.phase)) return this.snapshot();
    this.update({ phase: 'checking', version: null, size: null, percent: null });
    try {
      const result = await this.updater.checkForUpdates();
      if (!result) throw new Error('Updater unavailable.');
      if (!result.isUpdateAvailable) this.update({ phase: 'current' });
      else {
        const info = validateUpdateInfo(result.updateInfo, this.state.currentVersion);
        this.update({ phase: 'available', ...info });
      }
    } catch { this.update({ phase: 'error', version: null, size: null, percent: null }); }
    return this.snapshot();
  }
  async download() {
    if (!this.state.supported || this.state.phase !== 'available') return this.snapshot();
    this.update({ phase: 'downloading', percent: 0 });
    try { await this.updater.downloadUpdate(); this.update({ phase: 'downloaded', percent: 100 }); }
    catch { this.update({ phase: 'error', version: null, size: null, percent: null }); }
    return this.snapshot();
  }
  install() {
    if (!this.state.supported || this.state.phase !== 'downloaded') throw new Error('No update is ready to install.');
    this.update({ phase: 'installing' });
    try { this.updater.quitAndInstall(false, true); }
    catch { this.update({ phase: 'error', percent: null }); }
    return this.snapshot();
  }
}

// A check only fetches the feed. A separate explicit action is always required
// for both downloading and installing. The renderer never chooses a URL.
function startUpdateChecks(controller, { setDelay = setTimeout, setRepeat = setInterval, clearDelay = clearTimeout, clearRepeat = clearInterval } = {}) {
  if (!controller.snapshot().supported) return () => {};
  const run = () => { if (controller.snapshot().autoCheck) void controller.check(); };
  const first = setDelay(run, 15_000);
  const repeat = setRepeat(run, 4 * 60 * 60 * 1000);
  first?.unref?.(); repeat?.unref?.();
  return () => { clearDelay(first); clearRepeat(repeat); };
}

module.exports = { UpdateController, FEED_URL, MAX_INSTALLER_SIZE, compareVersions, validateUpdateInfo, allowedUpdateRequest, startUpdateChecks };
