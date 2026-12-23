/* Build a portable, unsigned Windows x64 folder with local extraction engines. */
'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const { packager } = require('@electron/packager');
const pkg = require('../package.json');
const root = path.resolve(__dirname, '..');
const binaries = {
  '7z.exe': '94205cfc054dd3bbeb978905bc619a65b3f04e9e73bb2717841110b6f46d962e',
  '7z.dll': '78bf6b668d75801e3aa180b4ccb16e6d8395fba80dec8a065055bb6f8dfabb82',
};
async function verify(file, expected) {
  const actual = createHash('sha256').update(await fs.readFile(file)).digest('hex');
  if (actual !== expected) throw new Error(`Unexpected SHA-256 for ${path.basename(file)}.`);
}
(async () => {
  await fs.access(path.join(root, 'dist', 'index.html'));
  for (const [file, hash] of Object.entries(binaries)) await verify(path.join(root, 'node_modules', '7zip-bin-full', 'win', 'x64', file), hash);
  await verify(path.join(root, 'vendor', '7zip-26.05-source.tar.gz'), '989c658cef4c13124ed1f4ff7330a6ce5ab22cefdbbc9daae9b2c110dde9a63b');
  const kept = new Set(['/package.json', '/node_modules', '/node_modules/@zip.js', '/node_modules/@zip.js/zip.js', '/node_modules/@zip.js/zip.js/package.json', '/node_modules/@zip.js/zip.js/index.cjs']);
  const output = await packager({
    dir: root, out: path.join(root, 'out'), overwrite: true, platform: 'win32', arch: 'x64',
    name: 'ZipBloom', executableName: 'ZipBloom', electronVersion: pkg.devDependencies.electron,
    electronZipDir: process.env.ZIPBLOOM_ELECTRON_ZIP_DIR || undefined,
    asar: true, prune: false, icon: path.join(root, 'assets', 'icon.ico'), appVersion: pkg.version,
    appCopyright: 'Copyright © 2026 Emmanuel Suah',
    win32metadata: { CompanyName: 'Emmanuel Suah', FileDescription: 'ZipBloom — local ZIP extractor', ProductName: 'ZipBloom', InternalName: 'ZipBloom', OriginalFilename: 'ZipBloom.exe' },
    ignore: (name) => Boolean(name) && !/^\/(dist|desktop|shared)(\/|$)/.test(name) && !kept.has(name),
  });
  for (const folder of output) {
    const engine = path.join(folder, 'resources', 'zip-engine'); await fs.mkdir(engine, { recursive: true });
    for (const file of Object.keys(binaries)) await fs.copyFile(path.join(root, 'node_modules', '7zip-bin-full', 'win', 'x64', file), path.join(engine, file));
    await fs.copyFile(path.join(root, 'PORTABLE-README.txt'), path.join(folder, 'START-HERE.txt'));
    await fs.copyFile(path.join(root, 'LICENSE'), path.join(folder, 'ZIPBLOOM-LICENSE.txt'));
    const notices = path.join(folder, 'THIRD-PARTY-NOTICES');
    await fs.cp(path.join(root, 'public', 'licenses'), notices, { recursive: true });
    for (const font of ['DM-SANS-LICENSE.txt', 'PLUS-JAKARTA-SANS-LICENSE.txt']) await fs.copyFile(path.join(root, 'public', 'fonts', font), path.join(notices, font));
    const source = path.join(folder, 'THIRD-PARTY-SOURCE'); await fs.mkdir(source, { recursive: true });
    await fs.copyFile(path.join(root, 'vendor', '7zip-26.05-source.tar.gz'), path.join(source, '7zip-26.05-source.tar.gz'));
    await fs.copyFile(path.join(root, 'vendor', 'README.txt'), path.join(source, 'README.txt'));
  }
  console.log('Packaged:', output.join(', '));
})().catch((error) => { console.error('Windows packaging failed:', error); process.exitCode = 1; });
