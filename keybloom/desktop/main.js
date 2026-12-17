/*
 * KeyBloom desktop host.
 * Copyright (C) 2026 Emmanuel Suah
 * SPDX-License-Identifier: GPL-2.0-or-later
 */
'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');
const { existsSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const { app, BrowserWindow, Menu, session, ipcMain, safeStorage } = require('electron');
const { LicenseController, createKeyStore, validateOrigin } = require('./license.cjs');
const { UpdateController, allowedUpdateRequest, startUpdateChecks } = require('./updater.cjs');

app.setName('KeyBloom');
app.setAppUserModelId('com.presenceguard.keybloom');
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
// Only automated desktop tests supply this override. It never changes the
// service origin or grants a license in a normal application launch.
if (process.env.KEYBLOOM_TEST_DATA_DIR) app.setPath('userData', path.resolve(process.env.KEYBLOOM_TEST_DATA_DIR));

let mainWindow = null, license = null, updates = null;
function trusted(event) {
  if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) throw new Error('Untrusted window.');
}
function send(channel, value) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, value);
}
async function writeAtomically(destination, contents) {
  const temporary = `${destination}.${randomUUID()}.tmp`;
  try { await fs.writeFile(temporary, contents, { flag: 'wx', mode: 0o600 }); await fs.rename(temporary, destination); }
  finally { await fs.rm(temporary, { force: true }).catch(() => {}); }
}
function configuredOrigin() {
  // This is written inside app.asar at build time, never supplied by the web
  // page, an IPC call, or a runtime environment variable.
  try {
    const config = require('./runtime-config.json');
    return config.licenseOrigin ? validateOrigin(config.licenseOrigin, { production: true }) : null;
  } catch { return null; }
}
async function createUpdates() {
  // A portable folder is never silently installed or replaced by an updater.
  const supported = process.platform === 'win32' && app.isPackaged && existsSync(path.join(process.resourcesPath, 'keybloom-installed-updates'));
  const settingsPath = path.join(app.getPath('userData'), 'update-settings.json');
  let autoCheck = true;
  if (supported) {
    try {
      const info = await fs.stat(settingsPath);
      if (info.isFile() && info.size <= 4096) {
        const value = JSON.parse(await fs.readFile(settingsPath, 'utf8')).autoCheck;
        if (typeof value === 'boolean') autoCheck = value;
      }
    } catch { /* default: background checks enabled */ }
    const updaterSession = session.fromPartition('electron-updater', { cache: false });
    updaterSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !allowedUpdateRequest(details.url) }));
  }
  return new UpdateController({
    updater: supported ? require('electron-updater').autoUpdater : null,
    supported, currentVersion: app.getVersion(), autoCheck,
    savePreference: (enabled) => writeAtomically(settingsPath, JSON.stringify({ autoCheck: enabled })),
    notify: (value) => send('keybloom:updates-changed', value),
  });
}

ipcMain.handle('keybloom:license-state', (event) => { trusted(event); return license.snapshot(); });
ipcMain.handle('keybloom:license-check', (event) => { trusted(event); return license.check(); });
ipcMain.handle('keybloom:license-activate', (event, key) => { trusted(event); return license.activate(key); });
ipcMain.handle('keybloom:license-release', (event) => { trusted(event); return license.release(); });
ipcMain.handle('keybloom:license-trial', (event) => { trusted(event); return license.useTrial(); });
ipcMain.handle('keybloom:license-practice', (event) => { trusted(event); return license.allowPractice(); });
ipcMain.handle('keybloom:updates-state', (event) => { trusted(event); return updates.snapshot(); });
ipcMain.handle('keybloom:updates-check', (event) => { trusted(event); return updates.check(); });
ipcMain.handle('keybloom:updates-download', (event) => { trusted(event); return updates.download(); });
ipcMain.handle('keybloom:updates-install', (event) => { trusted(event); return updates.install(); });
ipcMain.handle('keybloom:updates-auto-check', async (event, enabled) => {
  trusted(event);
  const before = updates.snapshot().autoCheck;
  const state = await updates.setAutoCheck(enabled);
  if (!before && enabled) void updates.check();
  return state;
});

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 640,
    backgroundColor: '#f8f8f3', title: 'KeyBloom — Your typing studio',
    icon: path.join(__dirname, '..', 'app', 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png'), show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false, contextIsolation: true, sandbox: true,
      webSecurity: true, allowRunningInsecureContent: false, devTools: false,
    },
  });
  mainWindow.removeMenu();
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  mainWindow.webContents.on('will-attach-webview', (event) => event.preventDefault());
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.loadFile(path.join(__dirname, '..', 'app', 'index.html'));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); }
  });
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    // The sandboxed renderer stays offline. Licensing uses a fixed HTTPS
    // origin in the main process; updates use a restricted separate session.
    session.defaultSession.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
      (_details, callback) => callback({ cancel: true }),
    );
    license = new LicenseController({ origin: configuredOrigin(), store: createKeyStore(safeStorage, app.getPath('userData')), notify: (value) => send('keybloom:license-changed', value) });
    updates = await createUpdates();
    // Tests may replace the transport only through the main-process debugger;
    // neither object nor arbitrary network access is exposed to the renderer.
    if (process.env.KEYBLOOM_TEST_DATA_DIR) { globalThis.__keybloomTestLicense = license; globalThis.__keybloomTestUpdates = updates; }
    createWindow();
    // The debugger-driven CI fixture initializes the controller itself, so
    // tests cannot accidentally call a real service or update feed.
    if (!process.env.KEYBLOOM_TEST_DATA_DIR) {
      void license.init();
      startUpdateChecks(updates);
    }
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  }).catch((error) => { console.error('KeyBloom could not start:', error.message); app.quit(); });
}
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
