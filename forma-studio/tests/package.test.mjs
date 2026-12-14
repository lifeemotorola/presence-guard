/* Forma Studio release staging test. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stageRelease } from '../scripts/stage-release.cjs';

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
    for (const file of ['INSTALL.txt', 'README.md', 'THREE-LICENSE.txt', 'MANIFOLD-LICENSE.txt', 'MANIFOLD-NOTICES.txt', 'GPL-3.0.txt',
      'SOURCE/INSTALL.txt', 'SOURCE/LICENSE', 'SOURCE/GPL-3.0.txt', 'SOURCE/MANIFOLD-LICENSE.txt', 'SOURCE/MANIFOLD-NOTICES.txt',
      'SOURCE/package.json', 'SOURCE/package-lock.json', 'SOURCE/app/editor.js', 'SOURCE/app/mesh.js', 'SOURCE/app/model.js',
      'SOURCE/app/viewport.js', 'SOURCE/app/solid.js', 'SOURCE/app/solid-worker.js', 'SOURCE/desktop/main.cjs', 'SOURCE/scripts/stage-release.cjs',
      'SOURCE/third-party/manifold-3d/SOURCE-INFO.txt', 'SOURCE/third-party/manifold-3d/LICENSE', 'SOURCE/third-party/manifold-3d/.clang-format', 'SOURCE/third-party/manifold-3d/.gersemirc', 'SOURCE/third-party/manifold-3d/src/boolean3.cpp',
      'SOURCE/third-party/manifold-3d/include/manifold/manifold.h', 'SOURCE/third-party/manifold-3d/bindings/wasm/bindings.cpp',
      'SOURCE/app/assets/fonts/DM-SANS-LICENSE.txt', 'SOURCE/app/assets/fonts/PLUS-JAKARTA-SANS-LICENSE.txt']) {
      await access(join(folder, file));
    }
    await assert.rejects(access(join(folder, 'SOURCE/app/bundle.js')), { code: 'ENOENT' });
    await assert.rejects(access(join(folder, 'SOURCE/node_modules')), { code: 'ENOENT' });
  } finally { await rm(folder, { recursive: true, force: true }); }
});
