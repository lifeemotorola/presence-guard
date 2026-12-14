/* Stage portable Forma Studio files. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');

async function updaterNotices(root) {
  const lock = JSON.parse(await fs.readFile(path.join(root, 'package-lock.json'), 'utf8'));
  const lines = ['Production dependencies used by the online updater (versions pinned in SOURCE/package-lock.json).', ''];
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
  // The portable download contains readable instructions, third-party notices,
  // and the app's preferred source form alongside the executable.
  for (const file of ['INSTALL.txt', 'README.md', 'THREE-LICENSE.txt', 'MANIFOLD-LICENSE.txt', 'MANIFOLD-NOTICES.txt', 'GPL-3.0.txt']) {
    await fs.copyFile(path.join(root, file), path.join(folder, file));
  }
  // Keep Electron's own LICENSE intact; give the app license a distinct name.
  await fs.copyFile(path.join(root, 'LICENSE'), path.join(folder, 'FORMA-LICENSE.txt'));
  const notices = await updaterNotices(root);
  await fs.writeFile(path.join(folder, 'UPDATER-NOTICES.txt'), notices);
  const source = path.join(folder, 'SOURCE');
  await fs.mkdir(source, { recursive: true });
  await fs.writeFile(path.join(source, 'UPDATER-NOTICES.txt'), notices);
  for (const directory of ['app', 'desktop', 'scripts', 'tests', 'third-party']) {
    await fs.cp(path.join(root, directory), path.join(source, directory), {
      recursive: true,
      filter: (src) => !src.endsWith(`${path.sep}bundle.js`) && !(directory === 'third-party' && path.relative(path.join(root, directory), src).split(path.sep).includes('build')),
    });
  }
  for (const file of ['package.json', 'package-lock.json', 'INSTALL.txt', 'README.md', 'LICENSE', 'GPL-3.0.txt', 'THREE-LICENSE.txt', 'MANIFOLD-LICENSE.txt', 'MANIFOLD-NOTICES.txt']) {
    await fs.copyFile(path.join(root, file), path.join(source, file));
  }
}
module.exports = { stageRelease };
