/* The renderer can only use dialogs and operate on the currently selected ZIP. */
'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('zipBloom', Object.freeze({
  chooseArchive: () => ipcRenderer.invoke('zipbloom:choose-archive'),
  openDropped: (file) => {
    const filePath = webUtils.getPathForFile(file);
    if (!filePath) return Promise.reject(new Error('Drop a ZIP file from your computer.'));
    return ipcRenderer.invoke('zipbloom:open-dropped', filePath);
  },
  chooseFolder: () => ipcRenderer.invoke('zipbloom:choose-folder'),
  extract: (options) => ipcRenderer.invoke('zipbloom:extract', options),
  cancel: () => ipcRenderer.invoke('zipbloom:cancel'),
  openResult: () => ipcRenderer.invoke('zipbloom:open-result'),
  onProgress: (callback) => {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on('zipbloom:progress', listener);
    return () => ipcRenderer.removeListener('zipbloom:progress', listener);
  },
}));
