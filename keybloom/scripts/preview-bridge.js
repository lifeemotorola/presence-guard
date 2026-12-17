/* Browser-only simulated Electron bridge. Never included in the packaged app. */
(() => {
  'use strict';
  const demoKey = `KB-${Array(5).fill('11111111').join('-')}`;
  const trial = () => ({
    phase: 'trial', allowed: true, busy: false, registered: false, persistent: false,
    trialExpiresAt: new Date(Date.now() + 30 * 86400000).toISOString(), notice: null,
  });
  let license = trial();
  let updates = { supported: true, phase: 'idle', autoCheck: true, currentVersion: '1.4.0', version: null, size: null, percent: null };
  const licenseListeners = new Set(), updateListeners = new Set();
  const snapshot = (state) => ({ ...state });
  const publishLicense = (patch) => {
    license = { ...license, ...patch };
    for (const listener of licenseListeners) listener(snapshot(license));
    return snapshot(license);
  };
  const publishUpdates = (patch) => {
    updates = { ...updates, ...patch };
    for (const listener of updateListeners) listener(snapshot(updates));
    return snapshot(updates);
  };
  const subscribe = (listeners, callback) => {
    if (typeof callback !== 'function') throw new TypeError('A callback is required.');
    listeners.add(callback);
    return () => listeners.delete(callback);
  };
  const checkUpdates = async () => {
    if (['downloading', 'downloaded'].includes(updates.phase)) return snapshot(updates);
    return publishUpdates({ phase: 'available', version: '1.5.0', size: 123456, percent: null });
  };

  window.keybloom = {
    license: {
      state: async () => snapshot(license),
      check: async () => snapshot(license),
      activate: async (key) => {
        const compact = typeof key === 'string' ? key.replace(/[\s-]/g, '').toUpperCase() : '';
        if (compact !== demoKey.replaceAll('-', '')) return publishLicense({ notice: 'invalid_or_in_use' });
        return publishLicense({ phase: 'licensed', allowed: true, registered: true, persistent: false, trialExpiresAt: null, notice: 'activated' });
      },
      release: async () => publishLicense({ ...trial(), notice: 'released' }),
      useTrial: async () => publishLicense(trial()),
      allowPractice: async () => license.allowed,
      onChange: (callback) => subscribe(licenseListeners, callback),
    },
    updates: {
      state: async () => snapshot(updates),
      check: checkUpdates,
      download: async () => {
        if (updates.phase !== 'available') return snapshot(updates);
        publishUpdates({ phase: 'downloading', percent: 0 });
        await new Promise((resolve) => setTimeout(resolve, 300));
        return publishUpdates({ phase: 'downloaded', percent: 100 });
      },
      install: async () => {
        if (updates.phase !== 'downloaded') return snapshot(updates);
        window.alert('Browser preview only: no installer was downloaded or run.');
        return publishUpdates({ phase: 'idle', version: null, size: null, percent: null });
      },
      setAutoCheck: async (enabled) => publishUpdates({ autoCheck: Boolean(enabled) }),
      onChange: (callback) => subscribe(updateListeners, callback),
    },
  };

  document.addEventListener('DOMContentLoaded', () => {
    const banner = document.createElement('aside');
    banner.className = 'keybloom-preview-banner';
    banner.setAttribute('aria-label', 'Browser preview information');
    banner.innerHTML = `<button type="button" aria-label="Dismiss preview information">×</button><strong>Browser preview</strong><p>Licensing and updates are simulated; no real key or installer is sent. Practice progress stays in this browser.</p><details><summary>Demo activation key</summary><code>${demoKey}</code></details>`;
    banner.querySelector('button').addEventListener('click', () => banner.remove());
    document.body.append(banner);
  });
  setTimeout(() => { if (updates.autoCheck && updates.phase === 'idle') void checkUpdates(); }, 15000);
})();
