/* Narrow path and WAV validation shared by the local Electron host and tests. */
'use strict';
const path = require('node:path');
const MAX_WAV_BYTES = 120 * 1024 * 1024;
function localAssetPath(webRoot, rawURL) {
  let url;
  try { url = new URL(rawURL); } catch { return null; }
  if (url.protocol !== 'stembloom:' || url.hostname !== 'app' || url.username || url.password || url.port) return null;
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { return null; }
  if (!pathname || pathname === '/') pathname = '/index.html';
  if (pathname.includes('\0') || pathname.includes('\\')) return null;
  const file = path.resolve(webRoot, `.${pathname}`);
  if (file === webRoot || !file.startsWith(`${webRoot}${path.sep}`)) return null;
  return file;
}
function validateWav(name, bytes) {
  if (typeof name !== 'string' || name.length < 5 || name.length > 120 || !/\.wav$/i.test(name) || /[\\/:*?"<>|\x00-\x1f]/.test(name) || name === '.' || name === '..' || /[. ]$/.test(name)) throw new Error('Invalid WAV filename.');
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 44 || bytes.byteLength > MAX_WAV_BYTES || String.fromCharCode(...bytes.subarray(0, 4)) !== 'RIFF' || String.fromCharCode(...bytes.subarray(8, 12)) !== 'WAVE') throw new Error('Invalid WAV data.');
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}
function validateExportCount(count = 4) {
  if (!Number.isSafeInteger(count) || count < 1 || count > 5) throw new Error('Invalid number of WAV files.');
  return count;
}
module.exports = { localAssetPath, validateWav, validateExportCount, MAX_WAV_BYTES };
