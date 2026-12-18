import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeChecksums, verifyChecksums } from '../windows/package.mjs';

test('Windows package checksums detect modified, missing, and added files', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'cutbloom-package-'));
  try {
    await mkdir(join(folder, 'app'));
    await writeFile(join(folder, 'CutBloom.exe'), 'example executable');
    await writeFile(join(folder, 'app', 'index.html'), 'example page');
    await writeChecksums(folder);
    await verifyChecksums(folder);
    const original = await readFile(join(folder, 'app', 'index.html'));
    await writeFile(join(folder, 'app', 'index.html'), 'changed');
    await assert.rejects(verifyChecksums(folder), /Checksum mismatch/);
    await writeFile(join(folder, 'app', 'index.html'), original);
    await writeFile(join(folder, 'extra.txt'), 'extra');
    await assert.rejects(verifyChecksums(folder), /do not match/);
    await rm(join(folder, 'extra.txt'));
    await rm(join(folder, 'app', 'index.html'));
    await assert.rejects(verifyChecksums(folder), /do not match/);
    await writeFile(join(folder, 'SHA256SUMS.txt'), `${'a'.repeat(64)}  ../outside\n`);
    await assert.rejects(verifyChecksums(folder), /Invalid checksum manifest/);
  } finally { await rm(folder, { recursive: true, force: true }); }
});
