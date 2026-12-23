/* Download the pinned SCNet graph used by StemBloom. MIT. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const target = join(root, 'public', 'models', 'scnet-f192.onnx');
const modelSize = 11378033;
const modelHash = '1d584543f01b9a4e7e315e8cd6a526dacd46a605fddb5c9b79de04c8f5745d65';
// Immutable Git blobs from Xpectrum commit 33f3296c8366276b2d66141e977b5b626869a617.
// They are the two halves of one gzip stream, not an executable.
const parts = [
  { blob: '72d7be1949a2572c43c57f5182fbaeb774e0373c', size: 5108277, hash: '130544e895ea0899468999d22689b3adeeedd71179c5f3416f0265de4941ef9c' },
  { blob: 'f3e55e1caafc920b7b4691b1895eda3bce0f2d03', size: 5108278, hash: 'dc924af16cb869e1dec419a6ea00fa2b9c17dc26bad36bc736d7de0c95202837' },
];
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const valid = (bytes) => bytes.length === modelSize && digest(bytes) === modelHash;

async function download(part) {
  const headers = { accept: 'application/vnd.github+json', 'user-agent': 'StemBloom-build/0.1' };
  if (process.env.GH_TOKEN) headers.authorization = `Bearer ${process.env.GH_TOKEN}`;
  const url = `https://api.github.com/repos/XiaoTianFan/Xpectrum/git/blobs/${part.blob}`;
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(120000) });
  if (!response.ok || !response.body) throw new Error(`Could not download SCNet model part (HTTP ${response.status}).`);
  const chunks = []; let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > 9_000_000) throw new Error('SCNet download exceeded the expected size.');
    chunks.push(chunk);
  }
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (data.encoding !== 'base64' || data.sha !== part.blob || typeof data.content !== 'string' || !/^[A-Za-z0-9+/=\r\n]+$/.test(data.content)) throw new Error('Invalid SCNet model response.');
  const bytes = Buffer.from(data.content, 'base64');
  if (bytes.length !== part.size || digest(bytes) !== part.hash) throw new Error('SCNet model part failed its checksum.');
  return bytes;
}

await mkdir(dirname(target), { recursive: true });
try {
  if (valid(await readFile(target))) {
    console.log('The pinned SCNet model is already available.');
    process.exit(0);
  }
} catch (error) { if (error.code !== 'ENOENT') throw error; }

let model;
if (process.env.STEMBLOOM_MODEL_SOURCE) {
  model = await readFile(process.env.STEMBLOOM_MODEL_SOURCE);
} else {
  console.log('Downloading the SCNet model (about 10 MB) from the pinned GitHub source…');
  const compressed = Buffer.concat(await Promise.all(parts.map(download)));
  model = gunzipSync(compressed, { maxOutputLength: modelSize + 1 });
}
if (!valid(model)) throw new Error('SCNet model failed its size or SHA-256 check.');
const temp = `${target}.${process.pid}.tmp`;
try {
  await writeFile(temp, model, { flag: 'wx' });
  await rename(temp, target);
} finally { await rm(temp, { force: true }); }
console.log('Verified SCNet model prepared for the local app.');
