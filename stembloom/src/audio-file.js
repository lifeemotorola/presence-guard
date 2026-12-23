import { checkDuration, checkFile, SAMPLE_RATE } from './audio-utils.js';

function mediaDuration(file) {
  return new Promise((resolve, reject) => {
    const media = document.createElement('audio');
    const url = URL.createObjectURL(file);
    let settled = false;
    const timer = setTimeout(() => finish(new Error('Audio information took too long to read. Try a WAV or MP3 file.')), 15000);
    function finish(error, duration) {
      if (settled) return;
      settled = true; clearTimeout(timer); media.removeAttribute('src'); media.load(); URL.revokeObjectURL(url);
      if (error) reject(error); else resolve(duration);
    }
    media.preload = 'metadata';
    media.onloadedmetadata = () => finish(null, media.duration);
    media.onerror = () => finish(new Error('This file could not be opened. Try a WAV or MP3 file.'));
    media.src = url;
  });
}

export async function decodeAudioFile(file) {
  checkFile(file);
  // Check duration before fully decoding a compressed file, then check the
  // decoded duration again; file size alone cannot bound decoded memory.
  checkDuration(await mediaDuration(file));
  let buffer;
  try {
    const decoder = new OfflineAudioContext(2, 1, SAMPLE_RATE);
    buffer = await decoder.decodeAudioData(await file.arrayBuffer());
  } catch { throw new Error('This audio format could not be decoded. Try a WAV or MP3 file.'); }
  checkDuration(buffer.duration);
  if (buffer.numberOfChannels < 1 || buffer.numberOfChannels > 2) throw new Error('Please use a mono or stereo audio file. Surround files are not supported.');
  if (buffer.sampleRate !== SAMPLE_RATE || buffer.length === 0) throw new Error('This audio file could not be prepared at 44.1 kHz.');
  return buffer;
}
