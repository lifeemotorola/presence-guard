/* Create a bounded, self-consistent installer feed. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const { createHash } = require('node:crypto');
const { validateUpdateInfo } = require('../desktop/updater.cjs');

async function hashes(file) {
  const sha256 = createHash('sha256'), sha512 = createHash('sha512');
  let size = 0;
  for await (const chunk of createReadStream(file)) { size += chunk.length; sha256.update(chunk); sha512.update(chunk); }
  return { size, sha256: sha256.digest('hex'), sha512: sha512.digest('base64') };
}
async function prepareUpdate(directory, version) {
  const name = `FormaStudio-Setup-${version}.exe`, mapName = `${name}.blockmap`;
  const setup = { name, ...await hashes(path.join(directory, name)) };
  const blockmap = { name: mapName, ...await hashes(path.join(directory, mapName)) };
  if (!blockmap.size || blockmap.size > 50 * 1024 * 1024) throw new Error('Invalid update blockmap size.');
  validateUpdateInfo({ version, files: [{ url: name, size: setup.size, sha512: setup.sha512 }], path: name, sha512: setup.sha512 }, '0.0.0');
  // This restricted YAML is accepted by electron-updater. It is written only
  // after hashing the actual installer, and the publisher verifies all bytes.
  const latest = `version: ${version}\nfiles:\n  - url: ${name}\n    sha512: ${setup.sha512}\n    size: ${setup.size}\npath: ${name}\nsha512: ${setup.sha512}\nreleaseDate: '${new Date().toISOString()}'\n`;
  const latestSha256 = createHash('sha256').update(latest).digest('hex');
  await fs.writeFile(path.join(directory, 'forma-studio.yml'), latest);
  const manifest = { schema: 1, version, setup, blockmap, latestSha256 };
  await fs.writeFile(path.join(directory, 'update-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}
module.exports = { hashes, prepareUpdate };
