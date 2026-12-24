/* Check that the Windows package has only the intended app and local engines. */
'use strict';
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const asar = require('@electron/asar');
try {
  const folder = path.resolve(__dirname, '..', 'out', 'ZipBloom-win32-x64');
  for (const name of ['ZipBloom.exe', 'resources/app.asar', 'resources/zip-engine/7z.exe', 'resources/zip-engine/7z.dll', 'START-HERE.txt', 'ZIPBLOOM-LICENSE.txt', 'THIRD-PARTY-NOTICES/7-ZIP-LICENSE.txt', 'THIRD-PARTY-NOTICES/ZIP-JS-LICENSE.txt', 'THIRD-PARTY-SOURCE/7zip-26.05-source.tar.gz', 'LICENSE', 'LICENSES.chromium.html']) assert.ok(fs.existsSync(path.join(folder, name)), `Missing package file: ${name}`);
  const archive = path.join(folder, 'resources', 'app.asar');
  const files = asar.listPackage(archive).map((name) => name.split('\\').join('/'));
  for (const name of ['/desktop/main.cjs', '/desktop/preload.cjs', '/desktop/engine.mjs', '/shared/safety.mjs', '/shared/reader.mjs', '/shared/volumes.mjs', '/node_modules/@zip.js/zip.js/package.json', '/node_modules/@zip.js/zip.js/index.cjs', '/dist/index.html']) assert.ok(files.includes(name), `Missing archive member: ${name}`);
  assert.ok(!files.some((name) => name.includes('/7zip-bin-full/') || name.startsWith('/tests/') || name.startsWith('/src/')), 'build tools and test sources must not be packaged');
  const hashes = { 'resources/zip-engine/7z.exe': '94205cfc054dd3bbeb978905bc619a65b3f04e9e73bb2717841110b6f46d962e', 'resources/zip-engine/7z.dll': '78bf6b668d75801e3aa180b4ccb16e6d8395fba80dec8a065055bb6f8dfabb82', 'THIRD-PARTY-SOURCE/7zip-26.05-source.tar.gz': '989c658cef4c13124ed1f4ff7330a6ce5ab22cefdbbc9daae9b2c110dde9a63b' };
  for (const [file, hash] of Object.entries(hashes)) assert.equal(createHash('sha256').update(fs.readFileSync(path.join(folder, file))).digest('hex'), hash, `Unexpected bytes: ${file}`);
  console.log('Package contains the renderer, isolated host, verified engines and required notices.');
} catch (error) {
  console.error(error);
  if (process.env.GITHUB_ACTIONS === 'true') console.log(`::error title=ZipBloom package verification failed::${String(error.stack || error).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')}`);
  process.exitCode = 1;
}
