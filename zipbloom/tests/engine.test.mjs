import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { ArchiveSession } from '../desktop/engine.mjs';
import { binary, tempDir, rawZip, encryptedZip, splitZip, make7z } from './helpers.mjs';

async function withDir(fn) { const dir = await tempDir(); try { await fn(dir); } finally { await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } }
async function open(file) { return ArchiveSession.open(file, { sevenZipPath: binary }); }
function safeIds(session) { return session.summary.rows.filter((row) => !row.blocked).map((row) => row.id); }

 test('extracts selected files and empty folders without overwriting an existing output', async () => withDir(async (dir) => {
  const archive = path.join(dir, 'trip.zip'), destination = path.join(dir, 'out'); await fs.mkdir(destination);
  await fs.writeFile(archive, rawZip([{ name: 'first.txt', data: 'first' }, { name: 'folder/second.txt', data: 'second' }, { name: 'empty/' }, { name: 'résumé.txt', data: 'unicode' }]));
  await fs.mkdir(path.join(destination, 'trip')); await fs.writeFile(path.join(destination, 'trip', 'first.txt'), 'keep me');
  const session = await open(archive), ids = session.summary.rows.filter((row) => row.path !== 'folder/second.txt').map((row) => row.id);
  const progress = []; const result = await session.extract({ destination, ids, limitGiB: 1, onProgress: (state) => progress.push(state) });
  assert.equal(result.name, 'trip (1)'); assert.equal(await fs.readFile(path.join(destination, 'trip', 'first.txt'), 'utf8'), 'keep me');
  assert.equal(await fs.readFile(path.join(result.outputPath, 'first.txt'), 'utf8'), 'first');
  assert.equal(await fs.readFile(path.join(result.outputPath, 'résumé.txt'), 'utf8'), 'unicode');
  assert.equal((await fs.stat(path.join(result.outputPath, 'empty'))).isDirectory(), true);
  await assert.rejects(fs.stat(path.join(result.outputPath, 'folder')));
  assert.ok(progress.at(-1).doneBytes === 12); assert.ok(!(await fs.readdir(destination)).some((name) => name.startsWith('.zipbloom-')));
  await session.close();
}));

test('previews but never writes traversal, absolute, link, device, or colliding names', async () => withDir(async (dir) => {
  const archive = path.join(dir, 'hostile.zip'), out = path.join(dir, 'out'); await fs.mkdir(out);
  await fs.writeFile(archive, rawZip([
    { name: '../escape.txt', data: 'bad' }, { name: '/root.txt', data: 'bad' }, { name: 'C:/evil', data: 'bad' },
    { name: 'link', data: '../elsewhere', mode: 0o120777 }, { name: 'NUL.txt', data: 'bad' },
    { name: 'Case.txt', data: 'bad' }, { name: 'case.TXT', data: 'bad' }, { name: 'safe/good.txt', data: 'good' },
  ]));
  const session = await open(archive); assert.equal(session.summary.blockedCount, 7);
  await assert.rejects(session.extract({ destination: out, ids: [0], limitGiB: 1 }), /unsafe/i);
  const result = await session.extract({ destination: out, ids: safeIds(session), limitGiB: 1 });
  assert.equal(await fs.readFile(path.join(result.outputPath, 'safe', 'good.txt'), 'utf8'), 'good');
  await assert.rejects(fs.stat(path.join(dir, 'escape.txt'))); assert.deepEqual(await fs.readdir(result.outputPath), ['safe']);
  await session.close();
}));

test('AES and ZipCrypto require the known password; a failure leaves no extracted folder', async () => withDir(async (dir) => {
  for (const crypto of [false, true]) {
    const filename = path.join(dir, crypto ? 'legacy.zip' : 'aes.zip'), out = path.join(dir, crypto ? 'out-legacy' : 'out-aes'); await fs.mkdir(out);
    await fs.writeFile(filename, await encryptedZip('secret.txt', 'very private', 'known password', crypto));
    const session = await open(filename); assert.equal(session.summary.encrypted, true);
    await assert.rejects(session.extract({ destination: out, ids: [0], password: 'wrong', limitGiB: 1 }));
    assert.deepEqual(await fs.readdir(out), []);
    const result = await session.extract({ destination: out, ids: [0], password: 'known password', limitGiB: 1 });
    assert.equal(await fs.readFile(path.join(result.outputPath, 'secret.txt'), 'utf8'), 'very private');
    await session.close();
  }
}));

test('7-Zip fallback streams a literal BZip2 entry and handles AES without exposing partial files', { timeout: 120000 }, async () => withDir(async (dir) => {
  const name = 'literal [abc] & file.txt', content = 'A longer highly compressible line with meaning.\n'.repeat(12000), out = path.join(dir, 'out'); await fs.mkdir(out);
  await fs.writeFile(path.join(dir, name), content);
  make7z('unusual.zip', [name], { cwd: dir, method: 'BZip2', password: 'knownpass' });
  const session = await open(path.join(dir, 'unusual.zip')); assert.equal(session.summary.rows[0].method, 12); assert.equal(session.summary.encrypted, true);
  await assert.rejects(session.extract({ destination: out, ids: [0], password: 'incorrect', limitGiB: 1 }));
  assert.deepEqual(await fs.readdir(out), []);
  const result = await session.extract({ destination: out, ids: [0], password: 'knownpass', limitGiB: 1 });
  assert.equal(await fs.readFile(path.join(result.outputPath, name), 'utf8'), content);
  await session.close();
}));

test('both .zip.001 slices and conventional .z01/.zip volumes are supported', async () => withDir(async (dir) => {
  const output = path.join(dir, 'out'); await fs.mkdir(output);
  const original = rawZip([{ name: 'data.txt', data: 'split data '.repeat(200) }]);
  const cut = Math.ceil(original.length / 3);
  for (let i = 0; i < 3; i++) await fs.writeFile(path.join(dir, `slices.zip.${String(i + 1).padStart(3, '0')}`), original.subarray(i * cut, (i + 1) * cut));
  let session = await open(path.join(dir, 'slices.zip.001')); assert.equal(session.summary.volumeCount, 3);
  let result = await session.extract({ destination: output, ids: [0], limitGiB: 1 });
  assert.equal(await fs.readFile(path.join(result.outputPath, 'data.txt'), 'utf8'), 'split data '.repeat(200)); await session.close();
  await fs.unlink(path.join(dir, 'slices.zip.002')); await assert.rejects(open(path.join(dir, 'slices.zip.001')), /missing/i);
  const data = new Uint8Array(3000).fill(65), parts = await splitZip(data);
  for (let i = 0; i < parts.length; i++) await fs.writeFile(path.join(dir, i === parts.length - 1 ? 'spanned.zip' : `spanned.z${String(i + 1).padStart(2, '0')}`), parts[i]);
  session = await open(path.join(dir, 'spanned.zip')); assert.equal(session.summary.volumeCount, parts.length);
  result = await session.extract({ destination: output, ids: [0], limitGiB: 1 });
  assert.deepEqual(await fs.readFile(path.join(result.outputPath, 'large.txt')), Buffer.from(data)); await session.close();
}));

test('damaged files, mismatched headers, cancellation, and changed archives do not publish files', async () => withDir(async (dir) => {
  const out = path.join(dir, 'out'); await fs.mkdir(out);
  const corrupt = rawZip([{ name: 'x.txt', data: 'hello world' }]); corrupt[30 + 'x.txt'.length] ^= 1;
  let file = path.join(dir, 'corrupt.zip'); await fs.writeFile(file, corrupt);
  let session = await open(file); await assert.rejects(session.extract({ destination: out, ids: [0], limitGiB: 1 })); await session.close();
  file = path.join(dir, 'mismatch.zip'); await fs.writeFile(file, rawZip([{ name: 'safe.txt', localName: 'evil.txt', data: 'data' }]));
  session = await open(file); await assert.rejects(session.extract({ destination: out, ids: [0], limitGiB: 1 }), /ambiguous|header|mismatch/i); await session.close();
  file = path.join(dir, 'cancel.zip'); await fs.writeFile(file, rawZip([{ name: 'big.txt', data: 'x'.repeat(1000000) }]));
  session = await open(file); const controller = new AbortController();
  await assert.rejects(session.extract({ destination: out, ids: [0], limitGiB: 1, signal: controller.signal, onProgress: ({ doneBytes }) => { if (doneBytes) controller.abort(); } }), /cancel|abort/i); await session.close();
  file = path.join(dir, 'changed.zip'); await fs.writeFile(file, rawZip([{ name: 'x.txt', data: 'x' }]));
  session = await open(file); await fs.appendFile(file, Buffer.from('changed'));
  await assert.rejects(session.extract({ destination: out, ids: [0], limitGiB: 1 }), /changed/i); await session.close();
  assert.deepEqual(await fs.readdir(out), []);
}));
