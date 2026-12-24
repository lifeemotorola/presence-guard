/* ZipBloom's local-only Electron host. */
'use strict';
const { app, BrowserWindow, dialog, ipcMain, protocol, session, shell } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');

const SCHEME = 'zipbloom', ORIGIN = `${SCHEME}://app`;
const root = path.resolve(__dirname, '..'), webRoot = path.join(root, 'dist');
let windowRef, archive, destination, active, lastOutput, Engine;
protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-features', 'MediaRouter,AutofillServerCommunication,OptimizationHints');
app.setAppUserModelId('com.emmanuelsuah.zipbloom');

const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.wasm': 'application/wasm' };
const securityHeaders = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'",
  'Cross-Origin-Resource-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff',
};
function localAsset(raw) {
  let url, pathname;
  try { url = new URL(raw); pathname = decodeURIComponent(url.pathname); } catch { return null; }
  if (url.protocol !== `${SCHEME}:` || url.hostname !== 'app' || url.username || url.password || url.port) return null;
  if (pathname === '/') pathname = '/index.html';
  if (pathname.includes('\0') || pathname.includes('\\')) return null;
  const file = path.resolve(webRoot, `.${pathname}`);
  return file.startsWith(`${webRoot}${path.sep}`) ? file : null;
}
async function assetResponse(request) {
  const file = localAsset(request.url);
  if (!file || !['GET', 'HEAD'].includes(request.method)) return new Response('Not found', { status: 404, headers: securityHeaders });
  try {
    const data = await fs.readFile(file), headers = { ...securityHeaders, 'Content-Type': mime[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Content-Length': String(data.length), 'Cache-Control': 'no-cache' };
    return new Response(request.method === 'HEAD' ? null : data, { status: 200, headers });
  } catch { return new Response('Not found', { status: 404, headers: securityHeaders }); }
}
function trusted(event) {
  return Boolean(windowRef && !windowRef.isDestroyed() && event.sender === windowRef.webContents && event.senderFrame === windowRef.webContents.mainFrame && event.senderFrame.url.startsWith(`${ORIGIN}/`));
}
function requireTrusted(event) { if (!trusted(event)) throw new Error('Untrusted window.'); }
function idle() { if (active) throw new Error('Wait for the current extraction to finish.'); }
function sevenZipPath() {
  if (app.isPackaged) return path.join(process.resourcesPath, 'zip-engine', '7z.exe');
  const platform = process.platform === 'win32' ? 'win/x64/7z.exe' : process.platform === 'darwin' ? 'mac/x64/7zz' : 'linux/x64/7zz';
  return path.join(root, 'node_modules', '7zip-bin-full', platform);
}
async function openArchive(filePath) {
  idle();
  if (typeof filePath !== 'string' || filePath.length > 32768) throw new Error('Choose a ZIP file.');
  const next = await Engine.open(filePath, { sevenZipPath: sevenZipPath() });
  const previous = archive; archive = next; lastOutput = null;
  if (previous) await previous.close().catch(() => {});
  return next.summary;
}
ipcMain.handle('zipbloom:choose-archive', async (event) => {
  requireTrusted(event); idle();
  const chosen = await dialog.showOpenDialog(windowRef, { title: 'Choose a ZIP archive', buttonLabel: 'Open ZIP', properties: ['openFile'], filters: [{ name: 'ZIP archives', extensions: ['zip', '001', 'z01'] }, { name: 'All files', extensions: ['*'] }] });
  if (chosen.canceled || !chosen.filePaths[0]) return null;
  return openArchive(chosen.filePaths[0]);
});
ipcMain.handle('zipbloom:open-dropped', async (event, filePath) => { requireTrusted(event); return openArchive(filePath); });
ipcMain.handle('zipbloom:choose-folder', async (event) => {
  requireTrusted(event); idle();
  const chosen = await dialog.showOpenDialog(windowRef, { title: 'Choose where extracted files should go', buttonLabel: 'Choose folder', properties: ['openDirectory', 'createDirectory'] });
  if (chosen.canceled || !chosen.filePaths[0]) return null;
  destination = chosen.filePaths[0]; return destination;
});
ipcMain.handle('zipbloom:extract', async (event, options) => {
  requireTrusted(event); idle();
  if (!archive) throw new Error('Open a ZIP archive first.');
  if (!destination) throw new Error('Choose a destination folder first.');
  if (!options || typeof options !== 'object' || !Array.isArray(options.ids)) throw new Error('Invalid extraction request.');
  const controller = new AbortController(); active = controller; lastOutput = null;
  try {
    const result = await archive.extract({ destination, ids: options.ids, password: options.password, limitGiB: options.limitGiB, preserveDates: options.preserveDates !== false, signal: controller.signal,
      onProgress: (progress) => { if (windowRef && !windowRef.isDestroyed()) windowRef.webContents.send('zipbloom:progress', progress); },
    });
    lastOutput = result.outputPath; return result;
  } finally { if (active === controller) active = null; }
});
ipcMain.handle('zipbloom:cancel', (event) => { requireTrusted(event); active?.abort(); });
ipcMain.handle('zipbloom:open-result', async (event) => {
  requireTrusted(event);
  if (!lastOutput) throw new Error('There is no extracted folder to open yet.');
  const result = await shell.openPath(lastOutput);
  if (result) throw new Error('Could not open the extracted folder.');
});

function createWindow() {
  const win = new BrowserWindow({ title: 'ZipBloom', width: 1440, height: 960, minWidth: 760, minHeight: 660, show: true, autoHideMenuBar: true, backgroundColor: '#f7f7fb',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, allowRunningInsecureContent: false, devTools: false },
  });
  windowRef = win;
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => { if (!url.startsWith(`${ORIGIN}/`)) event.preventDefault(); });
  win.webContents.on('will-redirect', (event) => event.preventDefault());
  win.on('closed', () => { active?.abort(); if (archive) archive.close().catch(() => {}); archive = null; if (windowRef === win) windowRef = null; });
  win.loadURL(`${ORIGIN}/index.html`);
}
app.whenReady().then(async () => {
  ({ ArchiveSession: Engine } = await import('./engine.mjs'));
  protocol.handle(SCHEME, assetResponse);
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const allowed = details.url.startsWith(`${ORIGIN}/`) || details.url.startsWith('blob:') || details.url.startsWith('data:');
    callback({ cancel: !allowed });
  });
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
}).catch((error) => { console.error('ZipBloom could not start:', error); app.quit(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
