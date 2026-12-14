/* Forma Studio's narrow desktop bridge. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('forma', Object.freeze({
  openProject: () => ipcRenderer.invoke('forma:open'),
  acceptOpenedProject: () => ipcRenderer.invoke('forma:accept-open'),
  forgetProject: () => ipcRenderer.invoke('forma:forget'),
  saveProject: (text, name, saveAs) => ipcRenderer.invoke('forma:save', text, name, saveAs),
  exportFile: (kind, bytes, name) => ipcRenderer.invoke('forma:export', kind, bytes, name),
  updates: Object.freeze({
    state: () => ipcRenderer.invoke('forma:updates-state'),
    check: () => ipcRenderer.invoke('forma:updates-check'),
    download: () => ipcRenderer.invoke('forma:updates-download'),
    install: () => ipcRenderer.invoke('forma:updates-install'),
    setAutoCheck: (enabled) => ipcRenderer.invoke('forma:updates-auto-check', enabled),
    onChange: (callback) => {
      if (typeof callback !== 'function') throw new TypeError('A callback is required.');
      const listener = (_event, value) => callback(value);
      ipcRenderer.on('forma:updates-changed', listener);
      return () => ipcRenderer.removeListener('forma:updates-changed', listener);
    },
  }),
}));
