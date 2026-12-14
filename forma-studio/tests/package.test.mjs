/* Forma Studio release staging test. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stageRelease } from '../scripts/stage-release.cjs';
import { makeSafeRemoveInclude } from '../scripts/nsis-safe-remove.cjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
test('portable staging preserves Electron notices and includes the source needed to rebuild', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'forma-stage-test-'));
  try {
    await writeFile(join(folder, 'LICENSE'), 'Existing Electron license');
    await stageRelease(root, folder);
    assert.equal(await readFile(join(folder, 'LICENSE'), 'utf8'), 'Existing Electron license');
    assert.deepEqual(await readFile(join(folder, 'FORMA-LICENSE.txt')), await readFile(join(root, 'LICENSE')));
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
    assert.equal(pkg.license, 'GPL-3.0-or-later');
    assert.equal(pkg.devDependencies['manifold-3d'], '4.0.0');
    const normalize = (text) => text.replace(/\r\n/g, '\n');
    assert.equal(normalize(await readFile(join(root, 'MANIFOLD-LICENSE.txt'), 'utf8')), normalize(await readFile(join(root, 'node_modules/manifold-3d/LICENSE'), 'utf8')));
    assert.match(await readFile(join(root, 'third-party/manifold-3d/SOURCE-INFO.txt'), 'utf8'), /Manifold 4\.0\.0/);
    assert.match(await readFile(join(folder, 'UPDATER-NOTICES.txt'), 'utf8'), /electron-updater/);
    assert.match(await readFile(join(folder, 'UPDATER-NOTICES.txt'), 'utf8'), /lazy-val/);
    assert.deepEqual(await readFile(join(folder, 'UPDATER-NOTICES.txt')), await readFile(join(folder, 'SOURCE/UPDATER-NOTICES.txt')));
    for (const file of ['INSTALL.txt', 'README.md', 'THREE-LICENSE.txt', 'MANIFOLD-LICENSE.txt', 'MANIFOLD-NOTICES.txt', 'GPL-3.0.txt',
      'SOURCE/INSTALL.txt', 'SOURCE/LICENSE', 'SOURCE/GPL-3.0.txt', 'SOURCE/MANIFOLD-LICENSE.txt', 'SOURCE/MANIFOLD-NOTICES.txt',
      'SOURCE/package.json', 'SOURCE/package-lock.json', 'SOURCE/app/editor.js', 'SOURCE/app/mesh.js', 'SOURCE/app/model.js',
      'SOURCE/app/viewport.js', 'SOURCE/app/solid.js', 'SOURCE/app/solid-worker.js', 'SOURCE/desktop/main.cjs', 'SOURCE/desktop/updater.cjs', 'SOURCE/scripts/stage-release.cjs', 'SOURCE/scripts/package-installer.cjs', 'SOURCE/scripts/nsis-safe-remove.cjs', 'SOURCE/tests/desktop-update-integration.cjs',
      'SOURCE/third-party/manifold-3d/SOURCE-INFO.txt', 'SOURCE/third-party/manifold-3d/LICENSE', 'SOURCE/third-party/manifold-3d/.clang-format', 'SOURCE/third-party/manifold-3d/.gersemirc', 'SOURCE/third-party/manifold-3d/src/boolean3.cpp',
      'SOURCE/third-party/manifold-3d/include/manifold/manifold.h', 'SOURCE/third-party/manifold-3d/bindings/wasm/bindings.cpp',
      'SOURCE/app/assets/fonts/DM-SANS-LICENSE.txt', 'SOURCE/app/assets/fonts/PLUS-JAKARTA-SANS-LICENSE.txt']) {
      await access(join(folder, file));
    }
    await assert.rejects(access(join(folder, 'SOURCE/app/bundle.js')), { code: 'ENOENT' });
    await assert.rejects(access(join(folder, 'SOURCE/node_modules')), { code: 'ENOENT' });
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('installer removal preserves unknown files and refuses unsafe inventory names', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'forma-safe-remove-'));
  try {
    await mkdir(join(folder, 'resources', 'nested'), { recursive: true });
    await writeFile(join(folder, 'FormaStudio.exe'), 'app');
    await writeFile(join(folder, 'resources', 'app.asar'), 'app data');
    await writeFile(join(folder, 'resources', 'nested', 'file.txt'), 'managed file');
    const include = await makeSafeRemoveInclude(folder);
    assert.match(include, /!macro customRemoveFiles/);
    assert.match(include, /\$\{ifNot\} \$\{isUpdated\}/);
    assert.match(include, /Delete \/REBOOTOK "\$INSTDIR\\FormaStudio\.exe"/);
    assert.match(include, /Delete \/REBOOTOK "\$INSTDIR\\resources\\nested\\file\.txt"/);
    assert.ok(include.indexOf('RMDir "$INSTDIR\\resources\\nested"') < include.indexOf('RMDir "$INSTDIR\\resources"'));
    assert.doesNotMatch(include, /RMDir\s+\/r|Delete[^\n]*\*/i);
    await writeFile(join(folder, 'personal.forma'), 'must never be bundled for deletion');
    await assert.rejects(makeSafeRemoveInclude(folder), /Project files/);
    await rm(join(folder, 'personal.forma'));
    await writeFile(join(folder, 'unsafe$name.txt'), 'unescaped NSIS variable');
    await assert.rejects(makeSafeRemoveInclude(folder), /Unsafe installed filename/);
  } finally { await rm(folder, { recursive: true, force: true }); }
});
