/* Installer safety and source packaging tests. GPL-2.0-or-later. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, mkdir, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { inventory, makeSafeRemoveInclude } = require('../scripts/nsis-safe-remove.cjs');
const { stageRelease } = require('../scripts/stage-release.cjs');

test('uninstall deletes only inventoried app files; updates never recursively delete the install folder', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'keybloom-installer-'));
  try {
    await mkdir(path.join(root, 'resources', 'app'), { recursive: true });
    await writeFile(path.join(root, 'KeyBloom.exe'), 'app');
    await writeFile(path.join(root, 'resources', 'app', 'asset.bin'), 'asset');
    const files = await inventory(root);
    assert.deepEqual(files.files.sort(), ['KeyBloom.exe', path.join('resources', 'app', 'asset.bin')].sort());
    const script = await makeSafeRemoveInclude(root);
    assert.match(script, /\$\{ifNot\} \$\{isUpdated\}/);
    assert.match(script, /Delete \/REBOOTOK "\$INSTDIR\\KeyBloom\.exe"/);
    assert.match(script, /Delete \/REBOOTOK "\$INSTDIR\\resources\\app\\asset\.bin"/);
    assert.doesNotMatch(script, /RMDir\s+\/r/i);
    assert.doesNotMatch(script, /personal\.txt/i, 'unknown user files are not listed for deletion');
    await writeFile(path.join(root, 'bad$name'), 'unsafe');
    await assert.rejects(makeSafeRemoveInclude(root), /Unsafe installed filename/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('staged distribution contains license, notices and buildable source without service secrets', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'keybloom-stage-'));
  try {
    await stageRelease(path.resolve(__dirname, '..'), folder);
    for (const file of ['KEYBLOOM-LICENSE.txt', 'UPDATER-NOTICES.txt', 'SOURCE/desktop/license.cjs', 'SOURCE/desktop/updater.cjs', 'SOURCE/scripts/package-installer.cjs', 'SOURCE/package-lock.json', 'SOURCE/LICENSE']) {
      assert.ok((await readFile(path.join(folder, file))).length > 0, file);
    }
    await assert.rejects(readFile(path.join(folder, 'SOURCE/license-service/.dev.vars')), { code: 'ENOENT' });
    assert.match(await readFile(path.join(folder, 'UPDATER-NOTICES.txt'), 'utf8'), /electron-updater/);
  } finally { await rm(folder, { recursive: true, force: true }); }
});
