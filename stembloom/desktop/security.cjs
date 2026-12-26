/* Narrow path and WAV validation shared by the local Electron host and tests. */
'use strict';
const path = require('node:path');
const MAX_WAV_BYTES = 120 * 1024 * 1024;
const INSTRUMENT_WINDOW = 131072;
const INSTRUMENT_INPUT_SAMPLES = 2 * INSTRUMENT_WINDOW;
const INSTRUMENT_OUTPUT_SAMPLES = 5 * 2 * INSTRUMENT_WINDOW;

// Only complete, fixed-size model windows can cross the native IPC bridge.
// Reject a small view into a huge backing buffer as well as non-finite input.
function validateInstrumentSamples(samples, expectedLength, checkFinite = true) {
  if (!(samples instanceof Float32Array) || samples.length !== expectedLength || samples.byteOffset !== 0 || samples.buffer.byteLength !== samples.byteLength) throw new Error('Invalid instrument audio window.');
  if (checkFinite) for (const value of samples) if (!Number.isFinite(value)) throw new Error('Instrument audio contains invalid samples.');
  return samples;
}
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
module.exports = { localAssetPath, validateWav, validateExportCount, validateInstrumentSamples, MAX_WAV_BYTES, INSTRUMENT_WINDOW, INSTRUMENT_INPUT_SAMPLES, INSTRUMENT_OUTPUT_SAMPLES };
