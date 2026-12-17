/* Stage KeyBloom source and dependency notices. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');
const { existsSync } = require('node:fs');

async function updaterNotices(root) {
  const lock = JSON.parse(await fs.readFile(path.join(root, 'package-lock.json'), 'utf8'));
  const lines = ['Production dependencies used by KeyBloom (versions pinned in SOURCE/package-lock.json).', ''];
  for (const [location, item] of Object.entries(lock.packages).filter(([name, value]) => name.startsWith('node_modules/') && !value.dev && !value.optional)) {
    const directory = path.join(root, ...location.split('/'));
    const files = await fs.readdir(directory);
    const license = files.find((name) => /^licen[sc]e(?:\.(?:md|txt))?$/i.test(name));
    lines.push(`===== ${location} ${item.version} (${item.license || 'see package'}) =====`);
    lines.push(license ? await fs.readFile(path.join(directory, license), 'utf8') : 'The npm package declares MIT but does not include a license file. lazy-val is by Vladimir Krivosheev; source: https://github.com/develar/lazy-val.');
    lines.push('');
  }
  return lines.join('\n');
}
async function stageRelease(root, folder) {
  for (const file of ['INSTALL.txt', 'README.md', 'STORY-CREDITS.txt']) await fs.copyFile(path.join(root, file), path.join(folder, file));
  // Do not replace Electron's own LICENSE. A standalone SOURCE copy has its
  // license inside the source root; the repository keeps it one level above.
  const licenseFile = existsSync(path.join(root, 'LICENSE')) ? path.join(root, 'LICENSE') : path.join(root, '..', 'LICENSE');
  await fs.copyFile(licenseFile, path.join(folder, 'KEYBLOOM-LICENSE.txt'));
  const notices = await updaterNotices(root);
  await fs.writeFile(path.join(folder, 'UPDATER-NOTICES.txt'), notices);
  const source = path.join(folder, 'SOURCE');
  await fs.mkdir(source, { recursive: true });
  for (const directory of ['app', 'desktop', 'scripts', 'tests']) await fs.cp(path.join(root, directory), path.join(source, directory), { recursive: true });
  for (const file of ['package.json', 'package-lock.json', 'INSTALL.txt', 'README.md', 'STORY-CREDITS.txt']) await fs.copyFile(path.join(root, file), path.join(source, file));
  await fs.copyFile(licenseFile, path.join(source, 'LICENSE'));
  await fs.writeFile(path.join(source, 'BUILD.txt'), 'KeyBloom source and build scripts are included here. Install Node.js 22, run npm ci, configure the deployed service origin, then run npm run package:win on Windows. The separately deployed Worker source and full history are available at https://github.com/lifeemotorola/presence-guard/tree/main/keybloom/license-service. See README.md for details.\n');
}
module.exports = { stageRelease, updaterNotices };
