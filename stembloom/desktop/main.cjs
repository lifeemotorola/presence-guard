/* StemBloom local-only Electron host. MIT. */
'use strict';
const { app, BrowserWindow, dialog, ipcMain, protocol, session, utilityProcess } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { localAssetPath, validateWav, validateExportCount } = require('./security.cjs');
const { NativeInstrumentService } = require('./native-service.cjs');

const SCHEME = 'stembloom';
const ORIGIN = 'stembloom://app';
const appRoot = path.resolve(__dirname, '..');
const webRoot = path.join(appRoot, 'dist');
const exportFolders = new Map();
const nativeInstruments = new NativeInstrumentService((...args) => utilityProcess.fork(...args), path.join(__dirname, 'native-instruments.cjs'));
let windowRef;

// The custom secure, standard origin lets the app load worker modules and WASM
// without exposing a localhost server or granting file:// access to the UI.
protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-features', 'MediaRouter,AutofillServerCommunication,OptimizationHints');
app.setAppUserModelId('com.emmanuelsuah.stembloom');

const contentTypes = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream', '.woff2': 'font/woff2', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8' };
const securityHeaders = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; media-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'",
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
};

async function assetResponse(request) {
  const file = localAssetPath(webRoot, request.url);
  if (!file || !['GET', 'HEAD'].includes(request.method)) return new Response('Not found', { status: 404, headers: securityHeaders });
  try {
    const info = await fs.stat(file);
    if (!info.isFile()) throw new Error('Not a file');
    const headers = { ...securityHeaders, 'Content-Type': contentTypes[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Content-Length': String(info.size), 'Cache-Control': 'no-cache' };
    if (request.method === 'HEAD') return new Response(null, { status: 200, headers });
    const data = await fs.readFile(file);
    return new Response(data, { status: 200, headers });
  } catch { return new Response('Not found', { status: 404, headers: securityHeaders }); }
}
function isTrusted(event) {
  return Boolean(windowRef && !windowRef.isDestroyed() && event.sender === windowRef.webContents && event.senderFrame === windowRef.webContents.mainFrame && event.senderFrame.url.startsWith(`${ORIGIN}/`));
}
function ensureTrusted(event) { if (!isTrusted(event)) throw new Error('Untrusted window.'); }
// The renderer may only start, stop, or submit one fixed-size audio window;
// it cannot select paths, commands, models, or execution providers.
ipcMain.handle('stembloom:instrument-start', (event) => { ensureTrusted(event); return nativeInstruments.start(); });
ipcMain.handle('stembloom:instrument-run', (event, samples) => { ensureTrusted(event); return nativeInstruments.run(samples); });
ipcMain.handle('stembloom:instrument-stop', (event) => { ensureTrusted(event); nativeInstruments.stop(); return true; });
ipcMain.handle('stembloom:save-wav', async (event, name, bytes) => {
  ensureTrusted(event);
  const data = validateWav(name, bytes);
  const selected = await dialog.showSaveDialog(windowRef, { title: 'Save WAV file', defaultPath: name, filters: [{ name: 'WAV audio', extensions: ['wav'] }], properties: ['showOverwriteConfirmation', 'createDirectory'] });
  if (selected.canceled || !selected.filePath) return { saved: false };
  if (!/\.wav$/i.test(selected.filePath)) throw new Error('Please save the file with a .wav extension.');
  await fs.writeFile(selected.filePath, data);
  return { saved: true, name: path.basename(selected.filePath) };
});
ipcMain.handle('stembloom:choose-folder', async (event, count) => {
  ensureTrusted(event);
  const remaining = validateExportCount(count);
  exportFolders.delete(event.sender.id);
  const selected = await dialog.showOpenDialog(windowRef, { title: 'Choose a folder for your WAV stems', buttonLabel: 'Save stems here', properties: ['openDirectory', 'createDirectory'] });
  if (selected.canceled || !selected.filePaths[0]) return false;
  exportFolders.set(event.sender.id, { folder: selected.filePaths[0], remaining });
  return true;
});
ipcMain.handle('stembloom:write-export', async (event, name, bytes) => {
  ensureTrusted(event);
  const data = validateWav(name, bytes), state = exportFolders.get(event.sender.id);
  if (!state || state.remaining <= 0) throw new Error('Choose an export folder first.');
  if (state.busy) throw new Error('Another export is already in progress.');
  state.busy = true;
  // Never overwrite an existing file during a bulk export.
  for (let index = 0; index < 1000; index++) {
    const candidate = index === 0 ? name : `${name.slice(0, -4)} (${index}).wav`;
    const destination = path.join(state.folder, candidate);
    let handle;
    try {
      handle = await fs.open(destination, 'wx');
      await handle.writeFile(data); await handle.close(); handle = null;
      state.remaining--; state.busy = false; if (!state.remaining) exportFolders.delete(event.sender.id);
      return { saved: true, name: candidate };
    } catch (error) {
      if (handle) { await handle.close().catch(() => {}); await fs.unlink(destination).catch(() => {}); }
      if (error.code !== 'EEXIST') { exportFolders.delete(event.sender.id); throw error; }
    }
  }
  exportFolders.delete(event.sender.id);
  throw new Error('Could not find an available filename in that folder.');
});
ipcMain.handle('stembloom:end-export', (event) => { ensureTrusted(event); exportFolders.delete(event.sender.id); });

function createWindow() {
  const win = new BrowserWindow({
    title: 'StemBloom', width: 1440, height: 960, minWidth: 760, minHeight: 660,
    backgroundColor: '#0b0f0d', show: true, autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, allowRunningInsecureContent: false, devTools: false },
  });
  windowRef = win;
  const contentsId = win.webContents.id;
  win.on('closed', () => { nativeInstruments.stop(); exportFolders.delete(contentsId); if (windowRef === win) windowRef = null; });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => { if (isMainFrame && !isInPlace) nativeInstruments.stop(); });
  win.webContents.on('render-process-gone', () => nativeInstruments.stop());
  win.webContents.on('will-navigate', (event, url) => { if (!url.startsWith(`${ORIGIN}/`)) event.preventDefault(); });
  win.webContents.on('will-redirect', (event) => event.preventDefault());
  win.loadURL(`${ORIGIN}/index.html`);
}

app.whenReady().then(async () => {
  protocol.handle(SCHEME, assetResponse);
  // No runtime network requests: model, fonts and WASM are bundled locally.
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const url = details.url;
    callback({ cancel: !(url.startsWith(`${ORIGIN}/`) || url.startsWith(`blob:${ORIGIN}/`) || url.startsWith('data:') || url === 'about:blank') });
  });
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  createWindow();
}).catch((error) => { console.error('StemBloom could not start:', error); app.quit(); });
app.on('window-all-closed', () => app.quit());
