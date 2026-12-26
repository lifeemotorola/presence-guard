/* Narrow export-only bridge; the renderer receives no filesystem access. */
'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('stemBloom', Object.freeze({
  saveWav: (filename, bytes) => ipcRenderer.invoke('stembloom:save-wav', filename, bytes),
  chooseExportFolder: (count) => ipcRenderer.invoke('stembloom:choose-folder', count),
  writeExport: (filename, bytes) => ipcRenderer.invoke('stembloom:write-export', filename, bytes),
  endExport: () => ipcRenderer.invoke('stembloom:end-export'),
  startInstrumentEngine: () => ipcRenderer.invoke('stembloom:instrument-start'),
  runInstrumentWindow: (samples) => ipcRenderer.invoke('stembloom:instrument-run', samples),
  stopInstrumentEngine: () => ipcRenderer.invoke('stembloom:instrument-stop'),
}));
