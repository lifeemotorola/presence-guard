import test from 'node:test';
import assert from 'node:assert/strict';
import { checkDuration, checkFile, encodeWav, formatSize, formatTime, mixInstrumental, safeBaseName, waveform } from '../src/audio-utils.js';
import { blockStarts, blendBlock, fillReflected } from '../src/separation-math.js';
import { INSTRUMENT_STEMS, lowOutput } from '../src/instrument-model.js';
import { StudioPlayer } from '../src/player.js';

test('time, size, filenames, and input limits are predictable', () => {
  assert.equal(formatTime(0), '0:00'); assert.equal(formatTime(69), '1:09'); assert.equal(formatTime(3661), '1:01:01');
  assert.equal(formatSize(2 * 1024 * 1024), '2.0 MB'); assert.equal(safeBaseName('A <song>: take?.mp3'), 'A song take');
  assert.equal(safeBaseName('CON.wav'), '_CON'); assert.equal(safeBaseName('../../evil.wav'), 'evil');
  assert.doesNotThrow(() => checkFile({ name: 'sound.wav', size: 200, type: 'audio/wav' }));
  assert.throws(() => checkFile({ name: 'archive.zip', size: 200, type: 'application/zip' }), /audio file/);
  assert.throws(() => checkFile({ name: 'sound.mp3', size: 81 * 1024 * 1024, type: 'audio/mpeg' }), /80 MB/);
  assert.doesNotThrow(() => checkDuration(600)); assert.throws(() => checkDuration(601), /10 minutes/); assert.throws(() => checkDuration(Infinity), /duration/);
});

test('16-bit WAV exports are valid, interleaved and protected from clipping', () => {
  const { buffer, gain } = encodeWav([Float32Array.of(0, 1, -1), Float32Array.of(0.5, -0.5, 0)]);
  const v = new DataView(buffer), text = (a, n) => String.fromCharCode(...new Uint8Array(buffer, a, n));
  assert.equal(text(0, 4), 'RIFF'); assert.equal(text(8, 4), 'WAVE'); assert.equal(v.getUint32(4, true), 48);
  assert.equal(v.getUint16(22, true), 2); assert.equal(v.getUint32(24, true), 44100); assert.equal(v.getUint16(34, true), 16); assert.equal(v.getUint32(40, true), 12);
  assert.equal(gain, 1); assert.equal(v.getInt16(44, true), 0); assert.equal(v.getInt16(46, true), 16384); assert.equal(v.getInt16(48, true), 32767); assert.equal(v.getInt16(52, true), -32768);
  const clipped = encodeWav([Float32Array.of(2, Number.NaN)]);
  assert.ok(clipped.gain < 0.5); assert.ok(new DataView(clipped.buffer).getInt16(44, true) <= 32767); assert.equal(new DataView(clipped.buffer).getInt16(46, true), 0);
  assert.throws(() => encodeWav([Float32Array.of(1), Float32Array.of(1, 2)]), /incomplete/);
});

test('instrumental sums the three non-vocal tracks, without changing them', () => {
  const make = (x) => ({ numberOfChannels: 2, length: 2, sampleRate: 44100, getChannelData: (i) => Float32Array.of(x + i, x + i) });
  const stems = { drums: make(1), bass: make(2), other: make(3), vocals: make(100) };
  const output = mixInstrumental(stems);
  assert.deepEqual([...output[0]], [6, 6]); assert.deepEqual([...output[1]], [9, 9]);
  assert.throws(() => mixInstrumental({ drums: make(1), bass: null, other: make(3) }), /incomplete/);
});

test('long-song blocks cover all samples and crossfade without doubling', () => {
  assert.deepEqual(blockStarts(30, 30, 4), [0]);
  assert.deepEqual(blockStarts(31, 30, 4), [0, 26]);
  assert.deepEqual(blockStarts(83, 30, 4), [0, 26, 52, 78]);
  assert.deepEqual(blockStarts(50, 30, 15), [0, 15, 30]);
  assert.throws(() => blockStarts(50, 30, 16), /Invalid/);
  const result = new Float32Array(7);
  blendBlock(result, Float32Array.of(1, 1, 1, 1, 1), 0, 3, true);
  blendBlock(result, Float32Array.of(1, 1, 1, 1, 1), 2, 3);
  assert.deepEqual([...result], [1, 1, 1, 1, 1, 1, 1]);
  const transition = new Float32Array(7);
  blendBlock(transition, Float32Array.of(1, 1, 1, 1, 1), 0, 3, true);
  blendBlock(transition, Float32Array.of(0, 0, 0, 0, 0), 2, 3);
  assert.deepEqual([...transition], [1, 1, 0.75, 0.5, 0.25, 0, 0]);
});

test('waveform is bounded even for silence', () => {
  assert.equal(waveform(null).length, 104); assert.deepEqual(waveform([new Float32Array(8)], 4), [0.06, 0.06, 0.06, 0.06]);
  assert.ok(waveform([Float32Array.of(0, 2, 1, 0)], 2).every((x) => x >= 0.06 && x <= 1));
});

test('original and stem sources share a clock; mute, mode, seek and pause work', async () => {
  const old = globalThis.AudioContext;
  class MockContext {
    constructor() { this.state = 'running'; this.currentTime = 10; this.destination = {}; }
    createGain() { return { gain: { value: 0 }, connect() {} }; }
    createBufferSource() { return { connect() {}, disconnect() {}, start(...args) { this.args = args; }, stop() { this.stopped = true; } }; }
    async resume() { this.state = 'running'; } async close() { this.state = 'closed'; }
  }
  globalThis.AudioContext = MockContext;
  try {
    const player = new StudioPlayer(), original = { duration: 5 };
    player.setAudio(original, Object.fromEntries(['vocals', 'drums', 'bass', 'other'].map((name) => [name, { duration: 5 }])));
    await player.play(); assert.equal(player.sources.length, 5); assert.ok(player.sources.every((s) => s.args[0] === 10.025 && s.args[1] === 0));
    player.setMode('stems'); assert.equal(player.gainNodes.original.gain.value, 0); assert.equal(player.gainNodes.vocals.gain.value, 1);
    player.setMuted('vocals', true); assert.equal(player.gainNodes.vocals.gain.value, 0);
    player.context.currentTime = 11.025; assert.ok(Math.abs(player.getTime() - 1) < 1e-6);
    player.pause(); assert.ok(Math.abs(player.offset - 1) < 1e-6); assert.equal(player.sources.length, 0);
    await player.seek(3); await player.play(); assert.ok(player.sources.every((s) => s.args[1] === 3));
    player.dispose();
  } finally { globalThis.AudioContext = old; }
});


test('instrument windows pad short audio by reflection and crossfade at 50 percent', () => {
  const padded = new Float32Array(9);
  fillReflected(padded, Float32Array.of(0, 1, 2, 3), 1, 3);
  assert.deepEqual([...padded], [1, 2, 3, 2, 1, 2, 3, 2, 1]);
  const single = new Float32Array(4); fillReflected(single, Float32Array.of(0.5), 0, 1);
  assert.deepEqual([...single], [0.5, 0.5, 0.5, 0.5]);
  assert.throws(() => fillReflected(padded, Float32Array.of(NaN), 0, 1), /invalid samples/);
  assert.throws(() => fillReflected(padded, Float32Array.of(1), 0, 0), /Invalid/);
  assert.deepEqual(INSTRUMENT_STEMS, ['drums', 'piano', 'guitar', 'violin', 'flute']);
});

test('low-output hints never suppress an estimate or claim an instrument was detected', () => {
  const original = [Float32Array.of(0.5, 0.5)];
  assert.equal(lowOutput([Float32Array.of(0, 0)], original), true);
  assert.equal(lowOutput([Float32Array.of(0.05, 0.05)], original), false);
});

test('the player accepts the five instrument estimates and discards stale tracks', async () => {
  const old = globalThis.AudioContext;
  class MockContext {
    constructor() { this.state = 'running'; this.currentTime = 1; this.destination = {}; }
    createGain() { return { gain: { value: 0 }, connect() {} }; }
    createBufferSource() { return { connect() {}, disconnect() {}, start() {}, stop() {} }; }
    async resume() {} async close() { this.state = 'closed'; }
  }
  globalThis.AudioContext = MockContext;
  try {
    const player = new StudioPlayer(), audio = { duration: 3 };
    player.setAudio(audio, Object.fromEntries(INSTRUMENT_STEMS.map((name) => [name, audio])));
    await player.play(); assert.equal(player.sources.length, 6);
    player.setMode('stems'); assert.equal(player.gainNodes.flute.gain.value, 1);
    player.setMuted('violin', true); assert.equal(player.gainNodes.violin.gain.value, 0);
    player.setAudio(audio, { vocals: audio, drums: audio, bass: audio, other: audio });
    assert.equal(player.gainNodes.flute.gain.value, 0);
    assert.equal(player.buffers.flute, undefined);
    player.dispose();
  } finally { globalThis.AudioContext = old; }
});
