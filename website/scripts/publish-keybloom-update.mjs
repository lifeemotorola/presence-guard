// Validate the update feed inside a verified KeyBloom Actions artifact.
// The caller uploads immutable versioned files before replacing keybloom.yml.
import { createWriteStream } from 'node:fs';
import { stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { compareVersions, validateUpdateInfo } = require('../../keybloom/desktop/updater.cjs');

const HEX = /^[a-f0-9]{64}$/;
const MAX_MANIFEST = 64 * 1024;
const MAX_BLOCKMAP = 50 * 1024 * 1024;

export function validateManifest(value) {
  if (!value || value.schema !== 1 || typeof value.version !== 'string' || !value.setup || !value.blockmap || !HEX.test(value.latestSha256 || '')) throw new Error('Invalid KeyBloom update manifest');
  const name = `KeyBloom-Setup-${value.version}.exe`;
  const setup = value.setup, blockmap = value.blockmap;
  validateUpdateInfo({ version: value.version, files: [{ url: setup.name, size: setup.size, sha512: setup.sha512 }], path: name, sha512: setup.sha512 }, '0.0.0');
  if (setup.name !== name || !HEX.test(setup.sha256 || '') || blockmap.name !== `${name}.blockmap` ||
      !Number.isSafeInteger(blockmap.size) || blockmap.size < 1 || blockmap.size > MAX_BLOCKMAP || !HEX.test(blockmap.sha256 || '')) throw new Error('Invalid KeyBloom update assets');
  return value;
}

export function parseLatest(text) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_MANIFEST) throw new Error('Invalid published update feed');
  const match = text.match(/^version: ([0-9.]+)\nfiles:\n  - url: (KeyBloom-Setup-[0-9.]+\.exe)\n    sha512: ([A-Za-z0-9+/]+={0,2})\n    size: ([0-9]+)\npath: ([^\n]+)\nsha512: ([A-Za-z0-9+/]+={0,2})\nreleaseDate: '(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)'\n$/);
  if (!match) throw new Error('Invalid published update feed');
  const [, version, url, sha512, size, path, rootSha] = match;
  validateUpdateInfo({ version, files: [{ url, sha512, size: Number(size) }], path, sha512: rootSha }, '0.0.0');
  return { version, url, sha512, size: Number(size) };
}

function readZipText(archive, member) {
  return execFileSync('unzip', ['-p', archive, member], { encoding: 'utf8', maxBuffer: MAX_MANIFEST, stdio: ['ignore', 'pipe', 'pipe'] });
}

async function extractMember(archive, member, destination, expected) {
  const child = spawn('unzip', ['-p', archive, member], { stdio: ['ignore', 'pipe', 'pipe'] });
  let errorText = '';
  child.stderr.on('data', (chunk) => { if (errorText.length < 2048) errorText += chunk.toString().slice(0, 2048); });
  const exited = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => code === 0 ? resolve() : reject(new Error(`Could not extract update asset: ${errorText}`)));
  });
  const hash = createHash('sha256'), hash512 = createHash('sha512');
  let bytes = 0;
  const counter = new Transform({ transform(chunk, _encoding, callback) {
    bytes += chunk.length;
    if (bytes > expected.size) return callback(new Error('Oversized KeyBloom update asset'));
    hash.update(chunk); hash512.update(chunk); callback(null, chunk);
  } });
  try {
    await Promise.all([pipeline(child.stdout, counter, createWriteStream(destination, { flags: 'wx' })), exited]);
    if (bytes !== expected.size || hash.digest('hex') !== expected.sha256 || hash512.digest('base64') !== expected.sha512) throw new Error('KeyBloom update asset failed its digest check');
  } catch (error) { child.kill(); throw error; }
}

export async function extractKeyBloomUpdate(archive, directory) {
  const listing = execFileSync('unzip', ['-Z1', archive], { encoding: 'utf8', maxBuffer: MAX_MANIFEST }).trim().split(/\r?\n/);
  if (listing.length !== 4 || new Set(listing).size !== 4 || listing.some((name) => !name || /[\\/]/.test(name))) throw new Error('Unexpected files in KeyBloom update artifact');
  const manifest = validateManifest(JSON.parse(readZipText(archive, 'update-manifest.json')));
  const expected = ['update-manifest.json', 'keybloom.yml', manifest.setup.name, manifest.blockmap.name];
  if (expected.some((name) => !listing.includes(name))) throw new Error('Missing KeyBloom update artifact file');
  const latestText = readZipText(archive, 'keybloom.yml');
  const latest = parseLatest(latestText);
  if (createHash('sha256').update(latestText).digest('hex') !== manifest.latestSha256 || latest.version !== manifest.version ||
      latest.url !== manifest.setup.name || latest.sha512 !== manifest.setup.sha512 || latest.size !== manifest.setup.size) throw new Error('KeyBloom update feed does not match its installer');
  for (const file of [manifest.setup, manifest.blockmap]) await extractMember(archive, file.name, join(directory, file.name), file);
  // Write the small, verified channel file only after validating both assets.
  const latestPath = join(directory, 'keybloom.yml');
  await writeFile(latestPath, latestText, { flag: 'wx' });
  if ((await stat(latestPath)).size === 0) throw new Error('Empty KeyBloom update feed');
  return { manifest, latestPath };
}

export async function readPublishedLatest(response) {
  if (!response.ok || !response.body) throw new Error(`Could not read current KeyBloom feed (HTTP ${response.status})`);
  const chunks = []; let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > MAX_MANIFEST) throw new Error('Published KeyBloom feed is too large');
    chunks.push(Buffer.from(chunk));
  }
  return parseLatest(Buffer.concat(chunks).toString('utf8'));
}

// upload(path, sha256, clobber) must confirm the uploaded asset before returning
// the refreshed release. It must never clobber the immutable versioned files.
export async function publishKeyBloomUpdate({ archive, directory, release, fetchLatest, upload }) {
  const { manifest, latestPath } = await extractKeyBloomUpdate(archive, directory);
  const asset = (name) => release.assets?.find((item) => item.name === name && item.state === 'uploaded');
  const previous = asset('keybloom.yml') ? await readPublishedLatest(await fetchLatest()) : null;
  const comparison = previous ? compareVersions(manifest.version, previous.version) : 1;
  if (comparison < 0) return { release, version: previous.version, changed: false };
  if (comparison === 0 && asset(manifest.setup.name) && asset(manifest.blockmap.name)) return { release, version: previous.version, changed: false };
  if (comparison === 0 && previous.sha512 !== manifest.setup.sha512) throw new Error('Published installer is missing and this rebuild differs. Increase the KeyBloom version.');
  for (const file of [manifest.setup, manifest.blockmap]) {
    const existing = asset(file.name);
    if (existing) {
      if ((existing.digest || '').toLowerCase() !== `sha256:${file.sha256}`) throw new Error(`${file.name} already exists with different bytes. Increase the KeyBloom version.`);
    } else release = await upload(join(directory, file.name), file.sha256, false);
  }
  if (comparison > 0) release = await upload(latestPath, manifest.latestSha256, true);
  return { release, version: manifest.version, changed: true };
}
