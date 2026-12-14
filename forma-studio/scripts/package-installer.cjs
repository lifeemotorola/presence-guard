/* Build the opt-in, per-user installable edition. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');
const { build, Platform, Arch } = require('electron-builder');
const { FEED_URL } = require('../desktop/updater.cjs');
const { prepareUpdate } = require('./prepare-update.cjs');
const { makeSafeRemoveInclude } = require('./nsis-safe-remove.cjs');
const { version } = require('../package.json');

(async () => {
  if (process.platform !== 'win32') throw new Error('Build the Windows installer on Windows. Run npm run package:win first.');
  const root = path.resolve(__dirname, '..');
  const portable = path.join(root, 'out', 'FormaStudio-win32-x64');
  const input = path.join(root, 'out', 'installer-input');
  const output = path.join(root, 'out', 'updates');
  const safeRemoveInclude = path.join(root, 'out', 'nsis-safe-remove.nsh');
  await fs.access(path.join(portable, 'resources', 'app.asar'));
  await fs.rm(input, { recursive: true, force: true });
  await fs.rm(output, { recursive: true, force: true });
  try {
    // Never add the installed-edition marker to the existing portable ZIP.
    await fs.cp(portable, input, { recursive: true });
    await fs.writeFile(path.join(input, 'resources', 'forma-installed-updates'), 'Installed edition; online updates are opt-in.\n');
    // prepackaged builds do not run electron-builder's afterPack hook.
    await fs.writeFile(path.join(input, 'resources', 'app-update.yml'), `provider: generic\nurl: ${FEED_URL}\nchannel: forma-studio\nupdaterCacheDirName: forma-studio-updater\n`);
    // electron-builder normally recursively removes the entire install folder
    // on updates and uninstall. Preserve personal files a user saved there.
    await fs.writeFile(safeRemoveInclude, await makeSafeRemoveInclude(input));
    await build({
      projectDir: root,
      prepackaged: input,
      targets: Platform.WINDOWS.createTarget(['nsis'], Arch.x64),
      publish: 'never',
      config: {
        appId: 'com.emmanuelsuah.formastudio', productName: 'Forma Studio', executableName: 'FormaStudio',
        directories: { output }, npmRebuild: false,
        win: { icon: path.join(root, 'app', 'assets', 'icon.ico'), signAndEditExecutable: false },
        nsis: {
          artifactName: 'FormaStudio-Setup-${version}.exe', oneClick: true, perMachine: false,
          include: safeRemoveInclude,
          allowElevation: false, runAfterFinish: false, deleteAppDataOnUninstall: false,
          createDesktopShortcut: true, shortcutName: 'Forma Studio',
        },
        publish: [{ provider: 'generic', url: FEED_URL, channel: 'forma-studio', useMultipleRangeRequest: false }],
      },
    });
    await prepareUpdate(output, version);
    console.log('Installer and update feed built in:', output);
  } finally {
    await fs.rm(input, { recursive: true, force: true });
    await fs.rm(safeRemoveInclude, { force: true });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
