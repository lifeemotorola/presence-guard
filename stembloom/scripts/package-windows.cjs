/* Build a self-contained, unsigned Windows x64 portable folder. */
'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');
const { packager } = require('@electron/packager');
const pkg = require('../package.json');

(async () => {
  const root = path.resolve(__dirname, '..');
  await fs.access(path.join(root, 'dist', 'models', 'scnet-f192.onnx'));
  try { await fs.access(path.join(root, 'dist', 'models', 'mega53-five.onnx')); }
  catch { throw new Error('The instrument model is missing. Run npm run fetch:instruments and rebuild first.'); }
  const output = await packager({
    dir: root, out: path.join(root, 'out'), overwrite: true,
    platform: 'win32', arch: 'x64', name: 'StemBloom', executableName: 'StemBloom',
    electronVersion: pkg.devDependencies.electron,
    electronZipDir: process.env.STEMBLOOM_ELECTRON_ZIP_DIR || undefined,
    asar: true, prune: false,
    icon: path.join(root, 'assets', 'icon.ico'),
    appVersion: pkg.version, appCopyright: 'Copyright © 2026 Emmanuel Suah',
    win32metadata: { CompanyName: 'Emmanuel Suah', FileDescription: 'StemBloom — local music stem studio', ProductName: 'StemBloom', InternalName: 'StemBloom', OriginalFilename: 'StemBloom.exe' },
    // The renderer is bundled; no build dependencies or source files are needed
    // inside the executable's app archive.
    ignore: (name) => Boolean(name) && !/^\/(dist|desktop)(\/|$)/.test(name) && name !== '/package.json',
  });
  for (const folder of output) {
    await fs.copyFile(path.join(root, 'PORTABLE-README.txt'), path.join(folder, 'START-HERE.txt'));
    await fs.copyFile(path.join(root, 'LICENSE'), path.join(folder, 'STEMBLOOM-LICENSE.txt'));
    await fs.cp(path.join(root, 'public', 'licenses'), path.join(folder, 'THIRD-PARTY-NOTICES'), { recursive: true });
    await fs.copyFile(path.join(root, 'public', 'fonts', 'DM-SANS-LICENSE.txt'), path.join(folder, 'THIRD-PARTY-NOTICES', 'DM-SANS-LICENSE.txt'));
    await fs.copyFile(path.join(root, 'public', 'fonts', 'PLUS-JAKARTA-SANS-LICENSE.txt'), path.join(folder, 'THIRD-PARTY-NOTICES', 'PLUS-JAKARTA-SANS-LICENSE.txt'));
  }
  console.log('Packaged:', output.join(', '));
})().catch((error) => { console.error('Windows packaging failed:', error); process.exitCode = 1; });
