import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeEntries, issueForEntry, assertSelection, archiveFolderName } from '../shared/safety.mjs';
import { orderVolumes } from '../shared/volumes.mjs';

const item = (filename, props = {}) => ({ filename, directory: filename.endsWith('/'), uncompressedSize: filename.endsWith('/') ? 0 : 1, compressedSize: filename.endsWith('/') ? 0 : 1, ...props });
test('unsafe, absolute, ambiguous, special, and Windows-incompatible names are blocked', () => {
  for (const name of ['../escape', '/absolute', 'C:/drive', 'a/../../evil', 'a\\file', 'a//b', 'a/./b', 'COM1.txt', 'con', 'a/NUL.csv', 'foo:bar', 'folder/file.', 'bad?.txt', 'bad\nfile', 'folder/']) {
    const props = name === 'folder/' ? { uncompressedSize: -1 } : {};
    assert.ok(issueForEntry(item(name, props)), `expected ${JSON.stringify(name)} to be blocked`);
  }
  assert.ok(issueForEntry(item('dir/', { uncompressedSize: 4 })));
  assert.ok(issueForEntry(item('dir/', { encrypted: true })));
  assert.ok(issueForEntry(item('link', { symlink: true })));
  assert.ok(issueForEntry(item('fifo', { unixMode: 0o010644 })));
  assert.ok(issueForEntry(item('safe', { rawFilename: Uint8Array.of(65, 10, 66) })));
  assert.equal(issueForEntry(item('folder/résumé.txt')), null);
});
test('duplicates, Unicode/case aliases, and file-as-parent conflicts are blocked in both directions', () => {
  const rows = analyzeEntries([
    item('same'), item('same'), item('Folder/a'), item('folder/b'), item('café.txt'), item('cafe\u0301.txt'),
    item('parent'), item('parent/child'), item('normal/'), item('normal/child'), item('other'),
  ]);
  for (let i = 0; i < 8; i++) assert.ok(rows[i].blocked, `${rows[i].path} must be blocked`);
  for (let i = 8; i < rows.length; i++) assert.equal(rows[i].blocked, null, `${rows[i].path} must remain available`);
});
test('selection is validated and output limits are enforced before writing', () => {
  const rows = analyzeEntries([item('a', { uncompressedSize: 2048 }), item('../bad')]);
  assert.throws(() => assertSelection(rows, [1], 1), /unsafe/);
  assert.throws(() => assertSelection(rows, [0, 0], 1), /select/i);
  assert.throws(() => assertSelection(rows, [0], 0.000001), /safety limit/);
  assert.equal(assertSelection(rows, [0], 1).bytes, 2048);
  assert.equal(archiveFolderName('CON.zip'), 'Extracted files');
  assert.equal(archiveFolderName('annual-report.zip.001'), 'annual-report');
});
test('volume ordering requires all known parts and supports ZIP-based containers', () => {
  const files = (names) => names.map((name) => ({ name }));
  assert.deepEqual(orderVolumes(files(['a.zip.003', 'a.zip.001', 'a.zip.002'])).files.map((x) => x.name), ['a.zip.001', 'a.zip.002', 'a.zip.003']);
  assert.deepEqual(orderVolumes(files(['a.zip', 'a.z02', 'a.z01'])).files.map((x) => x.name), ['a.z01', 'a.z02', 'a.zip']);
  assert.throws(() => orderVolumes(files(['a.zip.001', 'a.zip.003'])), /missing/i);
  assert.throws(() => orderVolumes(files(['a.zip', 'a.z02'])), /missing/i);
  assert.equal(orderVolumes(files(['book.epub'])).mode, 'single');
});
