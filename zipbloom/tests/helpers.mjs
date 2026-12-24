import { crc32 } from 'node:zlib';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import * as fs from 'node:fs/promises';
import os from 'node:os';
const require = createRequire(import.meta.url);
export const zip = require('@zip.js/zip.js');
zip.configure({ useWebWorkers: false });
export const binary = path.resolve('node_modules/7zip-bin-full', process.platform === 'win32' ? 'win/x64/7z.exe' : process.platform === 'darwin' ? 'mac/x64/7zz' : 'linux/x64/7zz');
export async function tempDir() { return fs.mkdtemp(path.join(os.tmpdir(), 'zipbloom-test-')); }

// Minimal fixture writer lets tests exercise names and headers rejected by safe ZIP writers.
export function rawZip(items) {
  const locals = [], centrals = []; let offset = 0;
  for (const item of items) {
    const name = Buffer.from(item.name), localName = Buffer.from(item.localName ?? item.name), data = Buffer.from(item.data ?? '');
    const checksum = crc32(data) >>> 0, directory = item.name.endsWith('/');
    const mode = item.mode ?? (directory ? 0o040755 : 0o100644);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(checksum, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(localName.length, 26);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(0x0314, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(checksum, 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(((mode << 16) | (directory ? 0x10 : 0)) >>> 0, 38); central.writeUInt32LE(offset, 42);
    locals.push(local, localName, data); centrals.push(central, name); offset += local.length + localName.length + data.length;
  }
  const centralDir = Buffer.concat(centrals), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(items.length, 8); end.writeUInt16LE(items.length, 10); end.writeUInt32LE(centralDir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralDir, end]);
}
export async function encryptedZip(name, content, password, zipCrypto = false) {
  const writer = new zip.ZipWriter(new zip.BlobWriter(), { useWebWorkers: false });
  await writer.add(name, new zip.TextReader(content), { password, zipCrypto, encryptionStrength: 3 });
  return Buffer.from(await (await writer.close()).arrayBuffer());
}
export async function splitZip(content) {
  const writers = [];
  async function* generator() { while (true) { const writer = new zip.BlobWriter(); writers.push(writer); yield writer; } }
  const archive = new zip.ZipWriter(new zip.SplitDataWriter(generator(), 1024), { useWebWorkers: false });
  await archive.add('large.txt', new zip.Uint8ArrayReader(content), { level: 0 }); await archive.close();
  return Promise.all(writers.map(async (writer) => Buffer.from(await (await writer.getData()).arrayBuffer())));
}
export function make7z(archive, files, { cwd, method = 'BZip2', password } = {}) {
  const args = ['a', '-tzip', `-mm=${method}`, '-y'];
  if (password) args.push('-mem=AES256', `-p${password}`);
  args.push(archive, ...files);
  execFileSync(binary, args, { cwd, stdio: 'pipe', windowsHide: true });
}
