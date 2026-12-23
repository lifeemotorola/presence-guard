/* Verify that the Windows package contains local AI assets, not build tools. */
'use strict';
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const path = require('node:path');
const asar = require('@electron/asar');
const archive = path.resolve(__dirname, '..', 'out', 'StemBloom-win32-x64', 'resources', 'app.asar');
const files = asar.listPackage(archive).map((name) => name.split('\\').join('/'));
for (const name of ['/desktop/main.cjs', '/desktop/preload.cjs', '/desktop/security.cjs', '/dist/models/scnet-f192.onnx', '/dist/runtime/ort-wasm-simd-threaded.wasm']) assert.ok(files.includes(name), `Missing ${name}`);
assert.ok(!files.some((name) => name.startsWith('/node_modules/')), 'build dependencies must not be packaged');
const model = asar.extractFile(archive, 'dist/models/scnet-f192.onnx');
assert.equal(model.length, 11378033);
assert.equal(createHash('sha256').update(model).digest('hex'), '1d584543f01b9a4e7e315e8cd6a526dacd46a605fddb5c9b79de04c8f5745d65');
console.log('Packaged app archive contains the verified local model and runtime.');
