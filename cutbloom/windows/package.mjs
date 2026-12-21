// Assemble and verify the portable Windows bundle. AGPL-3.0-only.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { cp, lstat, mkdir, readFile, readdir, rm, stat, writeFile, copyFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = join(root, 'out', 'CutBloom');
const manifestName = 'SHA256SUMS.txt';

async function fileHash(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

async function listFiles(folder, prefix = '') {
  const files = [];
  for (const name of (await readdir(join(folder, prefix))).sort()) {
    const relative = prefix ? `${prefix}/${name}` : name;
    if (relative === manifestName) continue;
    const info = await lstat(join(folder, relative));
    if (info.isSymbolicLink()) throw new Error(`Symlinks are not allowed in the package: ${relative}`);
    if (info.isDirectory()) files.push(...await listFiles(folder, relative));
    else if (info.isFile()) files.push(relative);
    else throw new Error(`Unexpected package entry: ${relative}`);
  }
  return files;
}

export async function writeChecksums(folder) {
  const files = await listFiles(folder);
  const lines = [];
  for (const name of files) lines.push(`${await fileHash(join(folder, name))}  ${name}`);
  await writeFile(join(folder, manifestName), `${lines.join('\n')}\n`, 'utf8');
}

export async function verifyChecksums(folder) {
  const lines = (await readFile(join(folder, manifestName), 'utf8')).trim().split(/\r?\n/);
  const expected = new Map();
  for (const line of lines) {
    const match = /^([a-f0-9]{64})  ([A-Za-z0-9_./-]+)$/.exec(line);
    if (!match || expected.has(match[2]) || match[2].startsWith('/') || match[2].split('/').some((part) => !part || part === '.' || part === '..')) {
      throw new Error('Invalid checksum manifest.');
    }
    expected.set(match[2], match[1]);
  }
  const files = await listFiles(folder);
  if (files.length !== expected.size || files.some((name) => !expected.has(name))) throw new Error('Package files do not match the checksum manifest.');
  for (const name of files) if (await fileHash(join(folder, name)) !== expected.get(name)) throw new Error(`Checksum mismatch: ${name}`);
}

async function verifyModelFiles(folder) {
  const assets = join(folder, 'ai-assets');
  const resources = JSON.parse(await readFile(join(assets, 'resources.json'), 'utf8'));
  const needed = ['/models/birefnet-lite', '/models/medium', '/onnxruntime-web/ort-wasm.wasm', '/onnxruntime-web/ort-wasm-simd.wasm'];
  for (const key of needed) {
    const entry = resources[key];
    if (!entry || !Array.isArray(entry.chunks) || !entry.chunks.length) throw new Error(`Missing model resource: ${key}`);
    for (const chunk of entry.chunks) {
      if (!/^[a-f0-9]{64}$/.test(chunk.hash)) throw new Error('Invalid model chunk name.');
      const path = join(assets, chunk.hash);
      if ((await stat(path)).size !== chunk.offsets[1] - chunk.offsets[0] || await fileHash(path) !== chunk.hash) {
        throw new Error(`Corrupt model chunk: ${chunk.hash}`);
      }
    }
  }
}

async function prepare() {
  const dist = join(root, 'dist');
  await verifyModelFiles(dist);
  // Only the generated package directory is replaced; personal files elsewhere
  // are never touched.
  await rm(output, { recursive: true, force: true });
  await mkdir(output, { recursive: true });
  await cp(dist, join(output, 'app'), { recursive: true });
  const indexPath = join(output, 'app', 'index.html');
  const index = await readFile(indexPath, 'utf8');
  if (!index.includes('</head>')) throw new Error('Built index.html is invalid.');
  await writeFile(indexPath, index.replace('</head>', '<meta name="cutbloom-windows-bundle" content="true" />\n  </head>'));
  await copyFile(join(root, 'windows', 'README-WINDOWS.txt'), join(output, 'README-WINDOWS.txt'));
  await copyFile(join(root, 'LICENSE.md'), join(output, 'LICENSE.md'));
  await copyFile(join(dist, 'source.zip'), join(output, 'SOURCE.zip'));
  console.log(`Prepared ${output}`);
}

async function main() {
  const command = process.argv[2];
  const folder = process.argv[3] ? resolve(process.argv[3]) : output;
  if (command === 'prepare') await prepare();
  else if (command === 'hash') { await writeChecksums(folder); console.log('Package checksums written.'); }
  else if (command === 'verify') { await verifyChecksums(folder); console.log('Every package file passed its checksum.'); }
  else throw new Error('Use: node windows/package.mjs prepare|hash|verify [package-directory]');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error); process.exitCode = 1; });
}
