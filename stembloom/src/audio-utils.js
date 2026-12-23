/* Audio and export helpers; all work stays on this device. MIT. */
export const SAMPLE_RATE = 44100;
export const MAX_SECONDS = 10 * 60;
export const MAX_FILE_BYTES = 80 * 1024 * 1024;
export const STEMS = ['vocals', 'drums', 'bass', 'other'];

export function formatTime(value) {
  const whole = Math.max(0, Math.floor(Number.isFinite(value) ? value : 0));
  const hours = Math.floor(whole / 3600), minutes = Math.floor((whole % 3600) / 60), seconds = whole % 60;
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}` : `${minutes}:${String(seconds).padStart(2, '0')}`;
}
export function formatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 KB';
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
export function safeBaseName(value) {
  let name = String(value || '').replace(/\.[^.]*$/, '').replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[. ]+|[. ]+$/g, '').slice(0, 80).trim();
  if (!name || /^\.+$/.test(name)) name = 'song';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name)) name = `_${name}`;
  return name;
}
export function checkFile(file) {
  if (!file || typeof file.size !== 'number' || file.size <= 0) throw new Error('Choose a non-empty audio file.');
  if (file.size > MAX_FILE_BYTES) throw new Error('Choose an audio file smaller than 80 MB.');
  if (!/^audio\//i.test(file.type || '') && !/\.(mp3|wav|flac|ogg|opus|m4a|aac)$/i.test(file.name || '')) throw new Error('Choose an audio file such as MP3 or WAV.');
}
export function checkDuration(duration) {
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('The audio duration could not be read. Try a WAV or MP3 file.');
  if (duration > MAX_SECONDS + 0.02) throw new Error('For this version, choose a song of 10 minutes or less.');
}

// A bounded, coarse waveform used only for display; it is not used by the AI.
export function waveform(channels, bins = 104) {
  const length = channels?.[0]?.length || 0;
  if (!length) return Array.from({ length: bins }, (_, i) => 0.12 + 0.15 * Math.abs(Math.sin(i * 1.72) * Math.cos(i * 0.37)));
  const values = new Array(bins);
  let highest = 0;
  for (let b = 0; b < bins; b++) {
    const start = Math.floor(b * length / bins), end = Math.floor((b + 1) * length / bins);
    const stride = Math.max(1, Math.floor((end - start) / 250));
    let peak = 0;
    for (let i = start; i < end; i += stride) for (const channel of channels) peak = Math.max(peak, Math.abs(channel[i] || 0));
    values[b] = peak; highest = Math.max(highest, peak);
  }
  return values.map((x) => highest > 0 ? Math.max(0.06, Math.min(1, x / highest)) : 0.06);
}

// 16-bit stereo or mono PCM WAV, with a shared gain only when needed to avoid
// clipping. Returns the gain so the UI can explain any automatic reduction.
export function encodeWav(channels, sampleRate = SAMPLE_RATE) {
  if (!Array.isArray(channels) || channels.length < 1 || channels.length > 2 || !Number.isSafeInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000) throw new Error('Unsupported WAV settings.');
  const length = channels[0]?.length;
  if (!Number.isSafeInteger(length) || length < 1 || channels.some((c) => !(c instanceof Float32Array) || c.length !== length)) throw new Error('Audio channels are incomplete.');
  const dataSize = length * channels.length * 2;
  if (dataSize > 0xffffffff - 36) throw new Error('This WAV file is too large.');
  let peak = 0;
  for (const channel of channels) for (let i = 0; i < length; i++) if (Number.isFinite(channel[i])) peak = Math.max(peak, Math.abs(channel[i]));
  const gain = peak > 1 ? 0.999 / peak : 1;
  const buffer = new ArrayBuffer(44 + dataSize), view = new DataView(buffer);
  const text = (offset, string) => { for (let i = 0; i < string.length; i++) view.setUint8(offset + i, string.charCodeAt(i)); };
  text(0, 'RIFF'); view.setUint32(4, 36 + dataSize, true); text(8, 'WAVE'); text(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channels.length, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * channels.length * 2, true);
  view.setUint16(32, channels.length * 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, dataSize, true);
  let offset = 44;
  for (let i = 0; i < length; i++) for (const channel of channels) {
    const value = Number.isFinite(channel[i]) ? Math.max(-1, Math.min(1, channel[i] * gain)) : 0;
    view.setInt16(offset, Math.round(value < 0 ? value * 32768 : value * 32767), true); offset += 2;
  }
  return { buffer, gain };
}

export function mixInstrumental(stems) {
  const tracks = ['drums', 'bass', 'other'].map((name) => stems[name]);
  if (tracks.some((track) => !track || track.numberOfChannels !== 2 || track.length !== tracks[0].length || track.sampleRate !== tracks[0].sampleRate)) throw new Error('Instrumental tracks are incomplete.');
  const channels = [new Float32Array(tracks[0].length), new Float32Array(tracks[0].length)];
  for (const track of tracks) for (let c = 0; c < 2; c++) {
    const input = track.getChannelData(c), output = channels[c];
    for (let i = 0; i < input.length; i++) output[i] += input[i];
  }
  return channels;
}
