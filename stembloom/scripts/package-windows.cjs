/* Build a self-contained, unsigned Windows x64 portable folder. */
'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');
const { packager } = require('@electron/packager');
const pkg = require('../package.json');

// Ship only the native CPU runtime needed by the utility process. The web UI
// remains bundled and the Windows binaries are unpacked together for dlopen.
function includeInPackage(rawName) {
  const name = rawName.replaceAll('\\', '/');
  if (!name || name === '/package.json' || /^\/(dist|desktop)(\/|$)/.test(name)) return true;
  if (name === '/node_modules') return true;
  const native = '/node_modules/onnxruntime-node';
  const common = '/node_modules/onnxruntime-common';
  if (name === native || name === `${native}/package.json` || name === `${native}/dist` || name.startsWith(`${native}/dist/`)) return true;
  if (name === common || name === `${common}/package.json` || name === `${common}/dist` || name === `${common}/dist/cjs` || name.startsWith(`${common}/dist/cjs/`)) return true;
  const binary = `${native}/bin/napi-v6/win32/x64`;
  return binary.startsWith(`${name}/`) || name === binary || [`${binary}/onnxruntime.dll`, `${binary}/onnxruntime_binding.node`].includes(name);
}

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
    asar: { unpackDir: 'node_modules/onnxruntime-node/bin/napi-v6/win32/x64' }, prune: false,
    icon: path.join(root, 'assets', 'icon.ico'),
    appVersion: pkg.version, appCopyright: 'Copyright © 2026 Emmanuel Suah',
    win32metadata: { CompanyName: 'Emmanuel Suah', FileDescription: 'StemBloom — local music stem studio', ProductName: 'StemBloom', InternalName: 'StemBloom', OriginalFilename: 'StemBloom.exe' },
    // The renderer is bundled; include only the two native runtime packages.
    ignore: (name) => !includeInPackage(name),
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
