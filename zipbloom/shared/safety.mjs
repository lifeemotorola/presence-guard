/* Archive names are data, never trusted destination paths. Shared by both runtimes. */
export const MAX_ENTRIES = 50000;
export const DEFAULT_LIMIT_GIB = 10;
export const MAX_LIMIT_GIB = 1024;
const INVALID = /[<>:"|?*\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u;
const RESERVED = /^(?:con|prn|aux|nul|clock\$|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(?:\..*)?$/i;

export function issueForEntry(entry) {
  const name = entry.filename;
  if (typeof name !== 'string' || !name || name.length > 4096) return 'Invalid or excessively long name';
  if (entry.rawFilename && Array.from(entry.rawFilename).some((byte) => byte < 32 || byte === 127)) return 'Name contains an unsafe control byte';
  if (name.includes('\\') || name.startsWith('/') || /^[a-z]:/i.test(name)) return 'Absolute or Windows-style path';
  if (INVALID.test(name)) return 'Name contains an unsafe character';
  const clean = entry.directory && name.endsWith('/') ? name.slice(0, -1) : name;
  const parts = clean.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) return 'Path contains an empty, dot, or parent component';
  if (parts.some((part) => part.length > 255 || /[. ]$/.test(part) || RESERVED.test(part.normalize('NFKC')))) return 'Name is not safe on Windows';
  if (entry.symlink) return 'Symbolic links are not extracted';
  const mode = Number(entry.unixMode || 0), type = mode & 0o170000;
  if (type && type !== 0o100000 && type !== 0o040000) return 'Special files are not extracted';
  if ((type === 0o040000 && !entry.directory) || (type === 0o100000 && entry.directory)) return 'Conflicting file type';
  for (const size of [entry.uncompressedSize, entry.compressedSize]) {
    if (!Number.isSafeInteger(size) || size < 0) return 'Invalid file size';
  }
  if (entry.directory && (entry.uncompressedSize !== 0 || entry.encrypted)) return 'Directory contains data or is encrypted';
  return null;
}

// Catch exact duplicates, case/Unicode collisions, and a file used as a parent.
// Explicit directory records may coexist with their descendants.
export function analyzeEntries(entries) {
  if (!Array.isArray(entries) || entries.length > MAX_ENTRIES) throw new Error(`This archive exceeds the ${MAX_ENTRIES.toLocaleString()} entry safety limit.`);
  const rows = entries.map((entry, id) => ({
    id, path: String(entry.filename ?? ''), directory: Boolean(entry.directory),
    size: Number(entry.uncompressedSize), compressedSize: Number(entry.compressedSize),
    encrypted: Boolean(entry.encrypted), method: Number(entry.compressionMethod),
    modified: entry.lastModDate instanceof Date && Number.isFinite(entry.lastModDate.getTime()) ? entry.lastModDate.toISOString() : null,
    blocked: issueForEntry(entry),
  }));
  const nodes = new Map();
  const mark = (ids) => { for (const id of ids) rows[id].blocked ||= 'Name collides with another archive entry'; };
  for (const row of rows) {
    if (row.blocked) continue;
    const components = (row.directory ? row.path.replace(/\/$/, '') : row.path).split('/');
    let key = '';
    for (let pos = 0; pos < components.length; pos++) {
      const part = components[pos], last = pos === components.length - 1;
      key += `/${part.normalize('NFKC').toLowerCase()}`;
      const kind = !last || row.directory ? 'directory' : 'file';
      let node = nodes.get(key);
      if (!node) {
        node = { part, kind, ids: new Set(), explicit: null, conflict: false };
        nodes.set(key, node);
      }
      if (node.conflict || node.part !== part || node.kind !== kind || (last && node.explicit !== null)) {
        node.conflict = true; mark([...node.ids, row.id]);
      }
      node.ids.add(row.id);
      if (last) node.explicit = row.id;
    }
  }
  return rows;
}

export function assertSelection(rows, ids, limitGiB = DEFAULT_LIMIT_GIB) {
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > rows.length || new Set(ids).size !== ids.length) throw new Error('Select at least one available item.');
  const limit = Number(limitGiB);
  if (!Number.isFinite(limit) || limit <= 0 || limit > MAX_LIMIT_GIB) throw new Error(`Choose an output limit between 0 and ${MAX_LIMIT_GIB} GiB.`);
  let bytes = 0;
  const selected = ids.map((id) => {
    if (!Number.isInteger(id) || id < 0 || id >= rows.length || rows[id].blocked) throw new Error('The selection contains an unsafe or invalid item.');
    bytes += rows[id].size;
    if (!Number.isSafeInteger(bytes) || bytes > limit * 1024 ** 3) throw new Error(`The selected files exceed the ${limit} GiB safety limit. Increase the limit in extraction settings if you trust this archive.`);
    return rows[id];
  });
  return { selected, bytes };
}

export function archiveFolderName(filename) {
  const base = String(filename || '').replace(/\.zip(?:\.\d+)?$/i, '').replace(/\.z\d+$/i, '');
  let name = [...base.replace(/[<>:"/\\|?*\u0000-\u001f\u007f-\u009f]/g, '_')].slice(0, 100).join('').replace(/[. ]+$/g, '');
  if (!name || name === '.' || name === '..' || RESERVED.test(name.normalize('NFKC'))) name = 'Extracted files';
  return name;
}
