/* Verify that the Windows package contains local AI assets, not build tools. */
'use strict';
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const asar = require('@electron/asar');
try {
  const folder = path.resolve(__dirname, '..', 'out', 'StemBloom-win32-x64');
  for (const name of ['StemBloom.exe', 'resources/app.asar', 'START-HERE.txt', 'STEMBLOOM-LICENSE.txt', 'THIRD-PARTY-NOTICES/XPECTRUM-NOTICES.txt', 'THIRD-PARTY-NOTICES/MEGA53-NOTICES.txt', 'LICENSE', 'LICENSES.chromium.html']) {
    assert.ok(fs.existsSync(path.join(folder, name)), `Missing package file: ${name}`);
  }
  const archive = path.join(folder, 'resources', 'app.asar');
  const files = asar.listPackage(archive).map((name) => name.split('\\').join('/'));
  for (const name of ['/desktop/main.cjs', '/desktop/preload.cjs', '/desktop/security.cjs', '/desktop/native-service.cjs', '/desktop/native-instruments.cjs', '/dist/models/scnet-f192.onnx', '/dist/models/mega53-five.onnx', '/dist/runtime/ort-wasm-simd-threaded.wasm', '/node_modules/onnxruntime-node/dist/index.js', '/node_modules/onnxruntime-common/dist/cjs/index.js']) assert.ok(files.includes(name), `Missing archive member: ${name}`);
  assert.ok(!files.some((name) => name.startsWith('/node_modules/') && !/^\/node_modules\/(onnxruntime-node|onnxruntime-common)(\/|$)/.test(name)), 'build dependencies must not be packaged');
  const binaryRoot = path.join('node_modules', 'onnxruntime-node', 'bin', 'napi-v6', 'win32', 'x64');
  for (const name of ['onnxruntime.dll', 'onnxruntime_binding.node']) {
    const packaged = path.join(folder, 'resources', 'app.asar.unpacked', binaryRoot, name);
    const source = path.resolve(__dirname, '..', binaryRoot, name);
    assert.ok(fs.existsSync(packaged), `Missing unpacked native runtime: ${name}`);
    assert.equal(createHash('sha256').update(fs.readFileSync(packaged)).digest('hex'), createHash('sha256').update(fs.readFileSync(source)).digest('hex'), `Unexpected native runtime: ${name}`);
  }
  const model = asar.extractFile(archive, path.join('dist', 'models', 'scnet-f192.onnx'));
  assert.equal(model.length, 11378033);
  assert.equal(createHash('sha256').update(model).digest('hex'), '1d584543f01b9a4e7e315e8cd6a526dacd46a605fddb5c9b79de04c8f5745d65');
  const instruments = asar.extractFile(archive, path.join('dist', 'models', 'mega53-five.onnx'));
  assert.equal(instruments.length, 217553438);
  assert.equal(createHash('sha256').update(instruments).digest('hex'), 'ae42375edd4cbe0e94844caa6f8a8525df73dbdde2522df7ffd4347ee0d34df1');
  console.log('Packaged app archive contains both verified local models and the runtime.');
} catch (error) {
  console.error(error);
  if (process.env.GITHUB_ACTIONS === 'true') {
    const message = String(error.stack || error).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
    console.log(`::error title=StemBloom package verification failed::${message}`);
  }
  process.exitCode = 1;
}
