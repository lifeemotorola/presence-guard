import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { prepareUpdate } from '../../keybloom/scripts/prepare-update.cjs';
import { extractKeyBloomUpdate, parseLatest, publishKeyBloomUpdate } from '../scripts/publish-keybloom-update.mjs';

async function fixture(version = '0.6.0') {
  const root = await mkdtemp(join(tmpdir(), 'keybloom-feed-test-'));
  const files = join(root, 'files'); await mkdir(files);
  const setup = `KeyBloom-Setup-${version}.exe`;
  await writeFile(join(files, setup), `installer ${version}`);
  await writeFile(join(files, `${setup}.blockmap`), `blockmap ${version}`);
  const manifest = await prepareUpdate(files, version);
  async function zip(extra = []) {
    const archive = join(root, `artifact-${Math.random().toString(36).slice(2)}.zip`);
    execFileSync('zip', ['-q', '-j', archive, ...[setup, `${setup}.blockmap`, 'keybloom.yml', 'update-manifest.json', ...extra].map((name) => join(files, name))]);
    return archive;
  }
  let count = 0;
  async function extractDir() { const dir = join(root, `extract-${++count}`); await mkdir(dir); return dir; }
  return { root, files, setup, manifest, zip, extractDir, cleanup: () => rm(root, { recursive: true, force: true }) };
}

test('the update feed is published only after the immutable installer and blockmap', async () => {
  const f = await fixture();
  try {
    const archive = await f.zip(), uploads = [];
    let release = { assets: [] };
    const result = await publishKeyBloomUpdate({ archive, directory: await f.extractDir(), release,
      fetchLatest: () => { throw new Error('No previous feed'); },
      upload: async (file, sha, clobber) => {
        uploads.push([basename(file), sha, clobber]);
        const bytes = await readFile(file);
        assert.equal(createHash('sha256').update(bytes).digest('hex'), sha);
        release = { assets: [...release.assets, { name: basename(file), state: 'uploaded', digest: `sha256:${sha}` }] };
        return release;
      },
    });
    assert.equal(result.version, '0.6.0');
    assert.equal(result.changed, true);
    assert.deepEqual(uploads.map(([name, , clobber]) => [name, clobber]), [[f.setup, false], [`${f.setup}.blockmap`, false], ['keybloom.yml', true]]);
    const current = await readFile(join(f.files, 'keybloom.yml'), 'utf8');
    assert.equal(parseLatest(current).version, '0.6.0');
    const again = await publishKeyBloomUpdate({ archive, directory: await f.extractDir(), release,
      fetchLatest: async () => new Response(current), upload: () => { throw new Error('Already published'); } });
    assert.equal(again.changed, false);
  } finally { await f.cleanup(); }
});

test('older versions never replace a newer feed and existing versioned files cannot be clobbered', async () => {
  const old = await fixture('0.6.0'), newer = await fixture('0.7.0');
  try {
    const archive = await old.zip(), latestNew = await readFile(join(newer.files, 'keybloom.yml'), 'utf8');
    const release = { assets: [{ name: 'keybloom.yml', state: 'uploaded' }] };
    const skipped = await publishKeyBloomUpdate({ archive, directory: await old.extractDir(), release,
      fetchLatest: async () => new Response(latestNew), upload: () => { throw new Error('must not publish older build'); } });
    assert.equal(skipped.version, '0.7.0'); assert.equal(skipped.changed, false);
    const existing = { assets: [{ name: old.setup, state: 'uploaded', digest: `sha256:${'a'.repeat(64)}` }] };
    await assert.rejects(publishKeyBloomUpdate({ archive, directory: await old.extractDir(), release: existing,
      fetchLatest: () => { throw new Error('no latest'); }, upload: () => { throw new Error('must not clobber'); } }), /already exists with different bytes/);
  } finally { await old.cleanup(); await newer.cleanup(); }
});

test('unexpected files, invalid metadata and changed installer bytes are refused', async () => {
  const f = await fixture();
  try {
    assert.throws(() => parseLatest('version: 999.0.0\npath: https://example.com/file.exe\n'));
    await writeFile(join(f.files, 'extra.txt'), 'not expected');
    await assert.rejects(extractKeyBloomUpdate(await f.zip(['extra.txt']), await f.extractDir()), /Unexpected files/);
    await writeFile(join(f.files, 'update-manifest.json'), JSON.stringify({ ...f.manifest, blockmap: { ...f.manifest.blockmap, sha512: Buffer.alloc(64).toString('base64') } }));
    await assert.rejects(extractKeyBloomUpdate(await f.zip(), await f.extractDir()), /digest check/);
    await writeFile(join(f.files, 'update-manifest.json'), JSON.stringify(f.manifest));
    await writeFile(join(f.files, f.setup), 'changed installer bytes');
    await assert.rejects(extractKeyBloomUpdate(await f.zip(), await f.extractDir()), /digest|Oversized/);
    await writeFile(join(f.files, 'keybloom.yml'), 'version: 0.7.0\n');
    await assert.rejects(extractKeyBloomUpdate(await f.zip(), await f.extractDir()), /Invalid published update feed/);
  } finally { await f.cleanup(); }
});
