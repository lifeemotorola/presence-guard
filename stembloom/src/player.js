/* One clock for the original and four synchronized stem tracks. */
import { STEMS } from './audio-utils.js';

export class StudioPlayer {
  constructor() {
    this.context = null; this.gainNodes = {}; this.sources = [];
    this.buffers = {}; this.levels = { original: 1, vocals: 1, drums: 1, bass: 1, other: 1 };
    this.muted = { original: false, vocals: false, drums: false, bass: false, other: false };
    this.master = 0.8; this.mode = 'original'; this.offset = 0; this.startedAt = 0; this.playing = false;
    this.onEnded = () => {};
  }
  async ensureContext() {
    if (!this.context || this.context.state === 'closed') {
      const context = new AudioContext({ latencyHint: 'interactive' });
      this.context = context;
      this.masterNode = context.createGain(); this.masterNode.gain.value = this.master; this.masterNode.connect(context.destination);
      for (const name of ['original', ...STEMS]) {
        const gain = context.createGain(); gain.connect(this.masterNode); this.gainNodes[name] = gain;
      }
      this.updateGains();
    }
    if (this.context.state !== 'running') await this.context.resume();
  }
  setAudio(original, stems = {}) {
    this.stop(); this.buffers = { original, ...stems }; this.offset = 0; this.mode = 'original'; this.updateGains();
  }
  setStems(stems) { this.buffers = { ...this.buffers, ...stems }; }
  setMode(mode) { if (mode === 'original' || (mode === 'stems' && STEMS.every((name) => this.buffers[name]))) { this.mode = mode; this.updateGains(); } }
  setLevel(name, value) { if (name in this.levels) { this.levels[name] = Math.max(0, Math.min(1, Number(value))); this.updateGains(); } }
  setMuted(name, value) { if (name in this.muted) { this.muted[name] = Boolean(value); this.updateGains(); } }
  setMaster(value) { this.master = Math.max(0, Math.min(1, Number(value))); if (this.masterNode) this.masterNode.gain.value = this.master; }
  updateGains() {
    for (const [name, node] of Object.entries(this.gainNodes)) {
      const active = this.mode === 'original' ? name === 'original' : name !== 'original';
      node.gain.value = active && !this.muted[name] ? this.levels[name] : 0;
    }
  }
  getTime() {
    if (!this.buffers.original) return 0;
    return Math.max(0, Math.min(this.buffers.original.duration, this.playing ? this.offset + (this.context.currentTime - this.startedAt) : this.offset));
  }
  async play() {
    if (!this.buffers.original || this.playing) return;
    await this.ensureContext();
    if (this.offset >= this.buffers.original.duration - 0.001) this.offset = 0;
    const context = this.context, offset = this.offset;
    this.sources = [];
    const startAt = context.currentTime + 0.025;
    for (const name of ['original', ...STEMS]) {
      if (!this.buffers[name]) continue;
      const source = context.createBufferSource(); source.buffer = this.buffers[name]; source.connect(this.gainNodes[name]);
      if (name === 'original') source.onended = () => {
        if (this.playing && this.getTime() >= this.buffers.original.duration - 0.08) {
          this.playing = false; this.offset = 0; this.sources = []; this.onEnded();
        }
      };
      this.sources.push(source); source.start(startAt, offset);
    }
    this.startedAt = startAt; this.playing = true;
  }
  stopSources() {
    for (const source of this.sources) { source.onended = null; try { source.stop(); } catch {} try { source.disconnect(); } catch {} }
    this.sources = [];
  }
  pause() { if (!this.playing) return; this.offset = this.getTime(); this.playing = false; this.stopSources(); }
  stop() { this.playing = false; this.stopSources(); this.offset = 0; }
  async seek(seconds) {
    if (!this.buffers.original) return;
    const wasPlaying = this.playing;
    if (wasPlaying) this.pause();
    this.offset = Math.max(0, Math.min(this.buffers.original.duration, seconds));
    if (wasPlaying) await this.play();
  }
  dispose() { this.stop(); if (this.context && this.context.state !== 'closed') this.context.close().catch(() => {}); }
}
