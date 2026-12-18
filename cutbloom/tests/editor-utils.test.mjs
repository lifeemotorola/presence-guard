import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_FILE_BYTES, validateFile, validateDimensions, historyLimit, outputFilename, formatDimensions, clamp, progressLabel } from '../src/editor-utils.js';

test('only supported, bounded, nonempty image files are accepted', () => {
  assert.equal(validateFile({ type: 'image/png', size: 100 }), '');
  assert.equal(validateFile({ type: 'image/jpeg', size: MAX_FILE_BYTES }), '');
  assert.equal(validateFile({ type: 'image/webp', size: 1 }), '');
  assert.match(validateFile(null), /Choose an image/);
  assert.match(validateFile({ type: 'image/svg+xml', size: 50 }), /JPG, PNG, or WebP/);
  assert.match(validateFile({ type: 'image/png', size: 0 }), /empty/);
  assert.match(validateFile({ type: 'image/png', size: MAX_FILE_BYTES + 1 }), /20 MB/);
});

test('image dimensions and memory-bounded history are checked', () => {
  assert.equal(validateDimensions(3000, 4000), '');
  assert.match(validateDimensions(4000, 4000), /12 megapixels/);
  assert.match(validateDimensions(6001, 1), /6,000/);
  assert.match(validateDimensions(0, 1), /invalid/);
  assert.equal(historyLimit(1024, 1024), 12);
  assert.equal(historyLimit(3000, 4000), 1);
});

test('export names, dimensions, and progress are safe and readable', () => {
  assert.equal(outputFilename('summer.photo.jpg'), 'summer.photo-cutbloom.png');
  assert.equal(outputFilename('../bad:name.png'), '..-bad-name-cutbloom.png');
  assert.equal(outputFilename(''), 'image-cutbloom.png');
  assert.equal(formatDimensions(1024, 2048), '1,024 × 2,048 px');
  assert.equal(clamp(300, 50, 200), 200);
  assert.deepEqual(progressLabel('fetch:/models/medium', 50, 100), { title: 'Downloading the AI model', percent: 39, detail: 'This larger download happens the first time.' });
  assert.equal(progressLabel('compute:inference', 0, 1).percent, 92);
});
