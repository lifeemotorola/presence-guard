'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { localAssetPath, validateWav, validateExportCount } = require('../desktop/security.cjs');

test('custom protocol serves only paths below the app directory', () => {
  const root = path.resolve('dist');
  assert.equal(localAssetPath(root, 'stembloom://app/'), path.join(root, 'index.html'));
  assert.equal(localAssetPath(root, 'stembloom://app/models/scnet-f192.onnx'), path.join(root, 'models', 'scnet-f192.onnx'));
  for (const bad of ['https://app/index.html', 'stembloom://evil/index.html', 'stembloom://user@app/index.html', 'stembloom://app/%2e%2e%2fsecret.txt', 'stembloom://app/%5csecret.txt', 'stembloom://app/%00secret.txt', 'stembloom://app/%broken', 'invalid']) assert.equal(localAssetPath(root, bad), null, bad);
});

test('export bridge accepts only bounded WAV bytes and safe filenames', () => {
  const valid = Buffer.alloc(44); valid.write('RIFF'); valid.write('WAVE', 8);
  assert.deepEqual(validateWav('song-vocals.wav', valid), valid);
  for (const name of ['../outside.wav', 'C:\\other.wav', 'bad/name.wav', 'bad?.wav', 'other.mp3', '', 'x'.repeat(121) + '.wav']) assert.throws(() => validateWav(name, valid), /filename/);
  assert.throws(() => validateWav('stem.wav', new Uint8Array(44)), /data/);
  assert.throws(() => validateWav('stem.wav', 'not bytes'), /data/);
});


test('bulk export allows only the bounded set of stem counts', () => {
  assert.equal(validateExportCount(), 4);
  for (const count of [1, 4, 5]) assert.equal(validateExportCount(count), count);
  for (const count of [0, 6, -1, 1.5, '5', null, Infinity]) assert.throws(() => validateExportCount(count), /number of WAV/);
});
