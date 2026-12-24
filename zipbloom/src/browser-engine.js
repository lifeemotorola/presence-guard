/* The web preview reads and writes on the user's device; no archive is uploaded. */
import * as zip from '@zip.js/zip.js';
import { archiveFolderName, assertSelection } from '../shared/safety.mjs';
import { archiveSummary, readArchive } from '../shared/reader.mjs';
zip.configure({ useWebWorkers: false });

const MEMORY_LIMIT = 256 * 1024 * 1024;
function checkAbort(signal) { if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError'); }
function randomSuffix() { const bytes = new Uint8Array(6); crypto.getRandomValues(bytes); return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join(''); }
async function directoryAt(root, parts, create = true) {
  let current = root;
  for (const part of parts) current = await current.getDirectoryHandle(part, { create });
  return current;
}
async function entryExists(parent, name) {
  for (const method of ['getFileHandle', 'getDirectoryHandle']) {
    try { await parent[method](name); return true; }
    catch (error) { if (error.name !== 'NotFoundError' && error.name !== 'TypeMismatchError') throw error; }
  }
  return false;
}
async function uniqueFolder(parent, base) {
  // The web filesystem API has no exclusive directory-create operation. A
  // random suffix plus an existence check avoids reusing a pre-existing folder.
  for (let i = 0; i < 20; i++) {
    const name = `${base} - ${randomSuffix()}`;
    if (!(await entryExists(parent, name))) return { name, handle: await parent.getDirectoryHandle(name, { create: true }) };
  }
  throw new Error('Could not create an unused output folder.');
}
async function writeEntry(entry, row, output, { password, signal, onChunk }) {
  let written = 0;
  const stream = new WritableStream({
    async write(chunk) {
      checkAbort(signal);
      if (written + chunk.byteLength > row.size) throw new Error('The archive produced more data than declared.');
      written += chunk.byteLength; await output.write(chunk); onChunk(chunk.byteLength);
    },
    async close() { await output.close(); },
    async abort(reason) { await output.abort?.(reason); },
  });
  await entry.getData(stream, { password, signal, checkCrc32: true, checkLocalDirectory: true, checkLocalFilename: true, checkOverlappingEntry: true, useWebWorkers: false });
  if (written !== row.size) throw new Error('An extracted file did not match its declared size.');
}
function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url; link.download = name; link.hidden = true; document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export class BrowserArchive {
  static async open(files) {
    const volumes = Array.from(files, (file) => ({ name: file.name, blob: file, size: file.size }));
    const opened = await readArchive(zip, volumes);
    return new BrowserArchive(opened, volumes.reduce((sum, item) => sum + item.size, 0));
  }
  constructor(opened, size) { this.opened = opened; this.summary = archiveSummary(opened, size); }
  async close() { await this.opened.reader.close(); }
  async extract({ ids, password = '', limitGiB, destination, signal, onProgress = () => {} }) {
    const { selected, bytes: total } = assertSelection(this.opened.rows, ids, limitGiB);
    if (selected.some((row) => row.encrypted) && !password) throw new Error('Enter the archive password to extract the selected files.');
    const files = selected.filter((row) => !row.directory);
    if (!destination && !files.length) throw new Error('Your browser can download files, but not an empty folder. Choose a destination folder instead.');
    let opfs;
    try { opfs = destination && navigator.storage?.getDirectory ? await navigator.storage.getDirectory() : null; }
    catch { opfs = null; }
    if (!opfs && total > MEMORY_LIMIT) throw new Error('This browser needs temporary local storage for selections over 256 MiB. Use the Windows app, select fewer files, or allow browser storage.');
    if (!destination && files.length > 100) throw new Error('Select 100 files or fewer for browser downloads, or choose a destination folder.');
    let stageName, stage, output, doneBytes = 0, completed = 0, lastReport = 0;
    const blobs = [], createdOutputEntries = [];
    const report = (current, phase = 'extracting', force = false) => {
      const now = Date.now();
      if (force || now - lastReport >= 100) { lastReport = now; onProgress({ doneBytes, totalBytes: total, completed, count: selected.length, current, phase }); }
    };
    try {
      if (opfs) {
        stageName = `zipbloom-${randomSuffix()}`;
        stage = await opfs.getDirectoryHandle(stageName, { create: true });
      }
      for (const row of selected) {
        checkAbort(signal); report(row.path);
        const parts = row.path.replace(/\/$/, '').split('/');
        if (row.directory) {
          if (stage) await directoryAt(stage, parts);
        } else if (stage) {
          const directory = await directoryAt(stage, parts.slice(0, -1));
          const target = await directory.getFileHandle(parts.at(-1), { create: true });
          const writer = await target.createWritable();
          try { await writeEntry(this.opened.entries[row.id], row, writer, { password, signal, onChunk: (n) => { doneBytes += n; report(row.path); } }); }
          catch (error) { await writer.abort().catch(() => {}); throw error; }
        } else {
          const chunks = [];
          const writer = { async write(chunk) { chunks.push(chunk.slice()); }, async close() {}, async abort() { chunks.length = 0; } };
          await writeEntry(this.opened.entries[row.id], row, writer, { password, signal, onChunk: (n) => { doneBytes += n; report(row.path); } });
          blobs.push({ row, blob: new Blob(chunks, { type: 'application/octet-stream' }) });
        }
        completed++; report(row.path);
      }
      checkAbort(signal); report('', 'extracting', true);
      if (!destination) {
        for (const { row, blob } of blobs) downloadBlob(blob, row.path.split('/').join(' — '));
        return { name: 'Downloads', count: files.length, bytes: total, downloads: true };
      }
      report('', 'saving', true);
      output = await uniqueFolder(destination, archiveFolderName(this.summary.name));
      const directories = new Map([['', output.handle]]);
      const ensureOutputDirectory = async (parts) => {
        let parent = output.handle, key = '';
        for (const name of parts) {
          key += `/${name}`;
          if (directories.has(key)) { parent = directories.get(key); continue; }
          if (await entryExists(parent, name)) throw new Error('The output folder changed while saving; no files were overwritten.');
          const next = await parent.getDirectoryHandle(name, { create: true });
          createdOutputEntries.push({ parent, name }); directories.set(key, next); parent = next;
        }
        return parent;
      };
      for (const row of selected) {
        checkAbort(signal); report(row.path, 'saving');
        const parts = row.path.replace(/\/$/, '').split('/');
        if (row.directory) { await ensureOutputDirectory(parts); continue; }
        const folder = await ensureOutputDirectory(parts.slice(0, -1));
        if (await entryExists(folder, parts.at(-1))) throw new Error('The output folder changed while saving; no files were overwritten.');
        const handle = await folder.getFileHandle(parts.at(-1), { create: true });
        createdOutputEntries.push({ parent: folder, name: parts.at(-1) });
        const writer = await handle.createWritable();
        const source = stage
          ? await (await (await directoryAt(stage, parts.slice(0, -1), false)).getFileHandle(parts.at(-1))).getFile()
          : blobs.find((item) => item.row.id === row.id).blob;
        await source.stream().pipeTo(writer, { signal });
      }
      return { name: output.name, count: selected.length, bytes: total, downloads: false };
    } catch (error) {
      for (const item of createdOutputEntries.reverse()) await item.parent.removeEntry(item.name).catch(() => {});
      if (output) await destination.removeEntry(output.name).catch(() => {});
      throw error;
    } finally {
      if (opfs && stageName) await opfs.removeEntry(stageName, { recursive: true }).catch(() => {});
    }
  }
}
