/* Local ZIP engine. Paths in archives are never passed to a filesystem extractor. */
import { createRequire } from 'node:module';
import { constants, openAsBlob } from 'node:fs';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { archiveFolderName, assertSelection } from '../shared/safety.mjs';
import { readArchive, archiveSummary } from '../shared/reader.mjs';

const require = createRequire(import.meta.url);
const zip = require('@zip.js/zip.js');
zip.configure({ useWebWorkers: false });
const execFileAsync = promisify(execFile);
const SUPPORTED = new Set(zip.getSupportedCompressionMethods().filter((method) => method.decompression).map((method) => method.compressionMethod));

function abortError() { const error = new Error('Extraction cancelled.'); error.name = 'AbortError'; return error; }
function checkAbort(signal) { if (signal?.aborted) throw abortError(); }

async function discoverVolumes(selectedPath) {
  const folder = path.dirname(selectedPath), selectedName = path.basename(selectedPath);
  const entries = (await fs.readdir(folder, { withFileTypes: true })).filter((item) => item.isFile() || item.isSymbolicLink()).map((item) => item.name);
  let names;
  const numbered = selectedName.match(/^(.*\.zip)\.(\d{3,})$/i);
  if (numbered) {
    const prefix = `${numbered[1].toLowerCase()}.`;
    names = entries.filter((name) => name.toLowerCase().startsWith(prefix) && /^\d{3,}$/.test(name.slice(prefix.length)));
  } else {
    const match = selectedName.match(/^(.*)\.(?:zip|z\d{2,})$/i);
    if (!match) names = [selectedName];
    else {
      const base = match[1].toLowerCase();
      names = entries.filter((name) => {
        const other = name.match(/^(.*)\.(zip|z\d{2,})$/i);
        return other && other[1].toLowerCase() === base;
      });
    }
  }
  if (names.length > 1000) throw new Error('This archive has too many volumes.');
  if (!names.some((name) => name.toLowerCase() === selectedName.toLowerCase())) throw new Error('The selected archive could not be found.');
  const volumes = [];
  for (const name of names) {
    const file = path.join(folder, name), stat = await fs.stat(file);
    if (!stat.isFile()) throw new Error('An archive volume is not a regular file.');
    volumes.push({ name, file, blob: await openAsBlob(file), size: stat.size, mtimeMs: stat.mtimeMs, ino: stat.ino, dev: stat.dev });
  }
  return volumes;
}

function resolvedEntry(root, entryPath) {
  const resolved = path.resolve(root, ...entryPath.replace(/\/$/, '').split('/'));
  if (resolved === root || !resolved.startsWith(`${root}${path.sep}`)) throw new Error('An archive path escapes the destination.');
  return resolved;
}

async function outputFolder(destination, archiveName) {
  const base = archiveFolderName(archiveName);
  for (let index = 0; index < 10000; index++) {
    const name = index ? `${base} (${index})` : base;
    const target = path.join(destination, name);
    try { await fs.mkdir(target, { mode: 0o700 }); return target; }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  throw new Error('Could not find an unused name for the extracted folder.');
}

// Publish with exclusive filesystem operations, never rename over an existing
// path. Hard links avoid copying on the same volume; filesystems without hard
// links fall back to an exclusive copy. Rollback removes only our own entries.
async function publishStage(stage, target, signal) {
  const files = [], directories = [target];
  const cleanup = async () => {
    for (const created of files.reverse()) {
      try {
        const current = await fs.lstat(created.path);
        if (current.isFile() && current.dev === created.dev && current.ino === created.ino) await fs.unlink(created.path);
      } catch { /* Preserve anything that was changed or removed independently. */ }
    }
    for (const directory of directories.reverse()) await fs.rmdir(directory).catch(() => {});
  };
  const copyDirectory = async (source, output) => {
    for (const item of await fs.readdir(source, { withFileTypes: true })) {
      checkAbort(signal);
      const src = path.join(source, item.name), dest = path.join(output, item.name);
      if (item.isDirectory()) {
        await fs.mkdir(dest, { mode: 0o700 }); directories.push(dest);
        await copyDirectory(src, dest);
      } else if (item.isFile()) {
        try { await fs.link(src, dest); }
        catch (error) {
          if (!['EPERM', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'EMLINK'].includes(error.code)) throw error;
          await fs.copyFile(src, dest, constants.COPYFILE_EXCL);
          const timestamp = await fs.stat(src);
          await fs.utimes(dest, timestamp.atime, timestamp.mtime).catch(() => {});
        }
        const stat = await fs.lstat(dest); files.push({ path: dest, dev: stat.dev, ino: stat.ino });
      } else throw new Error('An unexpected file appeared in the temporary extraction folder.');
    }
  };
  try { await copyDirectory(stage, target); checkAbort(signal); }
  catch (error) { await cleanup(); throw error; }
}

function parse7zListing(text) {
  const result = [];
  for (const block of text.split(/\r?\n\r?\n/)) {
    const fields = {};
    for (const line of block.split(/\r?\n/)) {
      const separator = line.indexOf(' = ');
      if (separator > 0) fields[line.slice(0, separator)] = line.slice(separator + 3);
    }
    if ('Path' in fields && 'Folder' in fields && 'Size' in fields) {
      result.push({ path: fields.Path.replaceAll('\\', '/').replace(/\/$/, ''), directory: fields.Folder === '+', size: Number(fields.Size) });
    }
  }
  return result;
}

async function list7z(binary, archive, listFile, signal) {
  const args = ['l', '-slt', '-ba', '-sccUTF-8', '-scsUTF-8', '-ssc', '-spd'];
  if (listFile) args.push(`-i@${listFile}`);
  args.push('--', archive);
  try {
    const { stdout } = await execFileAsync(binary, args, { encoding: 'utf8', windowsHide: true, maxBuffer: 24 * 1024 * 1024, timeout: 120000, signal });
    return parse7zListing(stdout);
  } catch (error) {
    checkAbort(signal);
    throw new Error('This ZIP could not be read by the additional compression engine. It may be damaged, incomplete, or unsupported.');
  }
}

const crcTable = Array.from({ length: 256 }, (_, value) => {
  for (let i = 0; i < 8; i++) value = (value & 1) ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1);
  return value >>> 0;
});
function crcUpdate(crc, chunk) { for (const byte of chunk) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8); return crc >>> 0; }

async function stream7z({ binary, archive, listFile, entry, password, signal, handle, onChunk }) {
  if (/[\r\n\0]/.test(password)) throw new Error('This compression method cannot use a password containing a line break.');
  const args = ['x', '-so', '-bd', '-bso0', '-bse2', '-bsp0', '-sccUTF-8', '-scsUTF-8', '-ssc', '-spd', `-i@${listFile}`, '--', archive];
  const child = spawn(binary, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  let stderr = '', bytes = 0, crc = 0xffffffff;
  const completed = new Promise((resolve) => {
    child.on('error', (error) => resolve({ error }));
    child.on('close', (code, killedSignal) => resolve({ code, killedSignal }));
  });
  child.stderr.on('data', (data) => { if (stderr.length < 16384) stderr += data.toString('utf8').slice(0, 16384 - stderr.length); });
  child.stdin.on('error', () => {}); // A failed process may close stdin before the password is read.
  child.stdin.end(`${password}\n`, 'utf8');
  const abort = () => child.kill();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    for await (const chunk of child.stdout) {
      checkAbort(signal);
      bytes += chunk.length;
      if (bytes > entry.uncompressedSize) throw new Error('The archive produced more data than declared.');
      crc = crcUpdate(crc, chunk);
      await handle.writeFile(chunk);
      onChunk(chunk.length);
    }
    const result = await completed;
    checkAbort(signal);
    if (result.error || result.code !== 0) {
      if (/password|encrypted|wrong password|data error/i.test(stderr) && entry.encrypted) throw new Error('The password is missing or incorrect, or an encrypted file is damaged.');
      throw new Error('An archive entry could not be extracted. The ZIP may be damaged or use an unsupported method.');
    }
    if (bytes !== entry.uncompressedSize || (entry.crc32 !== undefined && ((crc ^ 0xffffffff) >>> 0) !== (entry.crc32 >>> 0))) throw new Error('An extracted file did not pass its size or checksum check.');
  } catch (error) {
    child.kill();
    await completed;
    throw error;
  } finally {
    signal?.removeEventListener('abort', abort);
  }
}

export class ArchiveSession {
  static async open(selectedPath, { sevenZipPath } = {}) {
    const volumes = await discoverVolumes(path.resolve(selectedPath));
    const opened = await readArchive(zip, volumes);
    // First .001 or final .zip is the file 7-Zip opens to find adjacent volumes.
    const archivePath = opened.ordered.mode === 'concatenated' ? opened.ordered.files[0].file : opened.ordered.files.at(-1).file;
    return new ArchiveSession(opened, volumes, archivePath, sevenZipPath);
  }
  constructor(opened, volumes, archivePath, sevenZipPath) {
    this.opened = opened; this.volumes = volumes; this.archivePath = archivePath; this.sevenZipPath = sevenZipPath;
    this.summary = archiveSummary(opened, volumes.reduce((sum, item) => sum + item.size, 0));
    this.closed = false;
  }
  async close() { if (!this.closed) { this.closed = true; await this.opened.reader.close(); } }
  async assertUnchanged() {
    for (const previous of this.volumes) {
      const now = await fs.stat(previous.file);
      if (!now.isFile() || now.size !== previous.size || now.mtimeMs !== previous.mtimeMs || now.ino !== previous.ino || now.dev !== previous.dev) throw new Error('The archive changed after it was opened. Open it again before extracting.');
    }
  }
  async extract({ destination, ids, password = '', limitGiB, preserveDates = true, signal, onProgress = () => {} }) {
    if (this.closed) throw new Error('Open the archive again before extracting.');
    if (typeof destination !== 'string' || !(await fs.stat(destination)).isDirectory()) throw new Error('Choose a valid destination folder.');
    if (typeof password !== 'string' || password.length > 4096) throw new Error('The password is too long.');
    const { selected, bytes: total } = assertSelection(this.opened.rows, ids, limitGiB);
    if (selected.some((row) => row.encrypted) && !password) throw new Error('Enter the archive password to extract the selected files.');
    checkAbort(signal); await this.assertUnchanged();
    const destinationPath = await fs.realpath(destination);
    const stage = await fs.mkdtemp(path.join(destinationPath, '.zipbloom-'));
    let target = null, listDirectory = null, doneBytes = 0, completedFiles = 0, lastReport = 0;
    const report = (pathName = '', force = false) => {
      const now = Date.now();
      if (force || now - lastReport >= 100) { lastReport = now; onProgress({ doneBytes, totalBytes: total, completed: completedFiles, count: selected.length, current: pathName }); }
    };
    const rows = this.opened.rows;
    const needs7z = selected.some((row) => !row.directory && (!SUPPORTED.has(row.method) || (this.opened.entries[row.id].rawBitFlag & 0x40)));
    try {
      if (needs7z) {
        if (!this.sevenZipPath) throw new Error('This ZIP uses a compression method that is unavailable in this build.');
        if (rows.some((row) => row.blocked)) throw new Error('This ZIP contains unsafe names and an unsupported compression method. The additional engine cannot safely select its files.');
        const listing = await list7z(this.sevenZipPath, this.archivePath, null, signal);
        const reference = new Map(rows.map((row) => [`${row.path.replace(/\/$/, '')}\0${row.directory}`, row.size]));
        if (listing.length !== rows.length || new Set(listing.map((item) => `${item.path}\0${item.directory}`)).size !== rows.length || listing.some((item) => reference.get(`${item.path}\0${item.directory}`) !== item.size)) throw new Error('The compression engines interpret the archive names differently, so extraction was stopped.');
        listDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'zipbloom-list-'));
      }
      for (const row of selected) {
        checkAbort(signal); report(row.path);
        const file = resolvedEntry(stage, row.path);
        if (row.directory) {
          await fs.mkdir(file, { recursive: true, mode: 0o700 });
        } else {
          await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
          const handle = await fs.open(file, 'wx', 0o600);
          const entry = this.opened.entries[row.id];
          let written = 0;
          const onChunk = (amount) => { written += amount; doneBytes += amount; report(row.path); };
          try {
            if (!SUPPORTED.has(row.method) || (entry.rawBitFlag & 0x40)) {
              const listFile = path.join(listDirectory, 'selected.txt');
              await fs.writeFile(listFile, `${row.path}\n`, { encoding: 'utf8', mode: 0o600 });
              const match = await list7z(this.sevenZipPath, this.archivePath, listFile, signal);
              if (match.length !== 1 || match[0].path !== row.path || match[0].directory || match[0].size !== row.size) throw new Error('This filename cannot be selected safely by the additional compression engine.');
              await stream7z({ binary: this.sevenZipPath, archive: this.archivePath, listFile, entry, password, signal, handle, onChunk });
            } else {
              const writable = new WritableStream({
                async write(chunk) {
                  checkAbort(signal);
                  if (written + chunk.byteLength > row.size) throw new Error('The archive produced more data than declared.');
                  await handle.writeFile(chunk); onChunk(chunk.byteLength);
                },
              });
              await entry.getData(writable, { password, checkCrc32: true, checkLocalDirectory: true, checkLocalFilename: true, checkOverlappingEntry: true, useWebWorkers: false, signal });
              if (written !== row.size) throw new Error('An extracted file did not match its declared size.');
            }
          } finally { await handle.close(); }
          if (preserveDates && row.modified) {
            const date = new Date(row.modified);
            await fs.utimes(file, date, date).catch(() => {});
          }
        }
        completedFiles++; report(row.path);
      }
      checkAbort(signal); report('', true);
      // Publish only after all files have been decoded and checked. The output
      // directory is created exclusively; existing files are never overwritten.
      target = await outputFolder(destinationPath, this.summary.name);
      await publishStage(stage, target, signal);
      await fs.rm(stage, { recursive: true, force: true }).catch(() => {});
      return { outputPath: target, name: path.basename(target), count: selected.length, bytes: total };
    } catch (error) {
      // publishStage removes only the paths it created; never recursively delete
      // a destination that another process may have populated in the meantime.
      if (target) await fs.rmdir(target).catch(() => {});
      await fs.rm(stage, { recursive: true, force: true }).catch(() => {});
      throw error;
    } finally {
      if (listDirectory) await fs.rm(listDirectory, { recursive: true, force: true }).catch(() => {});
    }
  }
}

export { parse7zListing, resolvedEntry };
