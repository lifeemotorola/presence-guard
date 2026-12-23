import { MAX_ENTRIES, analyzeEntries } from './safety.mjs';
import { orderVolumes } from './volumes.mjs';

// Each volume is { name, blob }; splitting is seekable and doesn't buffer file contents.
export async function readArchive(zip, volumes) {
  const ordered = orderVolumes(volumes);
  const readers = ordered.files.map((file) => new zip.BlobReader(file.blob));
  const source = ordered.mode === 'concatenated'
    ? new zip.BlobReader(new Blob(ordered.files.map((file) => file.blob)))
    : ordered.mode === 'split' ? new zip.SplitDataReader(readers) : readers[0];
  const reader = new zip.ZipReader(source, {
    strictness: 'balanced', filenameValidation: 'tolerant', useWebWorkers: false,
    checkLocalDirectory: true, checkLocalFilename: true, checkCrc32: true,
  });
  try {
    const entries = [];
    for await (const entry of reader.getEntriesGenerator()) {
      entries.push(entry);
      if (entries.length > MAX_ENTRIES) throw new Error(`This archive exceeds the ${MAX_ENTRIES.toLocaleString()} entry safety limit.`);
    }
    return { reader, entries, rows: analyzeEntries(entries), ordered };
  } catch (error) {
    await reader.close().catch(() => {});
    throw error;
  }
}

export function archiveSummary(opened, size) {
  const { rows, ordered } = opened;
  let totalBytes = 0;
  for (const row of rows) if (!row.blocked) totalBytes += row.size;
  return {
    name: ordered.name, archiveBytes: size, volumeCount: ordered.files.length,
    totalBytes, rows, encrypted: rows.some((row) => row.encrypted && !row.blocked),
    blockedCount: rows.filter((row) => row.blocked).length,
  };
}

export function friendlyError(error) {
  const message = String(error?.message || error || 'Unknown error').replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '');
  if (/abort|cancel/i.test(message)) return 'Extraction cancelled. Incomplete output was cleaned up where possible.';
  if (/password|authentication code/i.test(message)) return 'The password is missing or incorrect, or an encrypted file is damaged.';
  if (/unsupported.*compression|unsupported.*method|compression.*not supported|codec/i.test(message)) return 'This compression or encryption method is not supported here. Try the Windows app for more ZIP formats.';
  if (/end of central directory|eocd|zip file|not a zip|invalid signature|unexpected end|missing zip64|corrupted|invalid (?:compressed|uncompressed|crc)|crc-?32/i.test(message)) return 'This ZIP is incomplete or damaged, or a required volume is missing.';
  if (/notreadable|the requested file could not be read|file.*changed/i.test(message)) return 'The archive changed or could not be read. Open it again and retry.';
  if (/permission|access.*denied|eacces|eperm/i.test(message)) return 'Permission was denied. Choose a location you can write to and try again.';
  if (/no space|enospc/i.test(message)) return 'There is not enough free space in the destination.';
  return message.length > 250 ? `${message.slice(0, 247)}…` : message;
}
