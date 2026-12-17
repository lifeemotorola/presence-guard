/* KeyBloom's narrow desktop bridge. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

function onChange(channel, callback) {
  if (typeof callback !== 'function') throw new TypeError('A callback is required.');
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}
contextBridge.exposeInMainWorld('keybloom', Object.freeze({
  license: Object.freeze({
    state: () => ipcRenderer.invoke('keybloom:license-state'),
    check: () => ipcRenderer.invoke('keybloom:license-check'),
    activate: (key) => ipcRenderer.invoke('keybloom:license-activate', key),
    release: () => ipcRenderer.invoke('keybloom:license-release'),
    useTrial: () => ipcRenderer.invoke('keybloom:license-trial'),
    allowPractice: () => ipcRenderer.invoke('keybloom:license-practice'),
    onChange: (callback) => onChange('keybloom:license-changed', callback),
  }),
  updates: Object.freeze({
    state: () => ipcRenderer.invoke('keybloom:updates-state'),
    check: () => ipcRenderer.invoke('keybloom:updates-check'),
    download: () => ipcRenderer.invoke('keybloom:updates-download'),
    install: () => ipcRenderer.invoke('keybloom:updates-install'),
    setAutoCheck: (enabled) => ipcRenderer.invoke('keybloom:updates-auto-check', enabled),
    onChange: (callback) => onChange('keybloom:updates-changed', callback),
  }),
}));
