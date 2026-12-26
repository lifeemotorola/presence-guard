/* One bounded request at a time to a disposable native inference process. */
'use strict';
const { INSTRUMENT_INPUT_SAMPLES, INSTRUMENT_OUTPUT_SAMPLES, validateInstrumentSamples } = require('./security.cjs');

class NativeInstrumentService {
  constructor(fork, script, timeoutMs = 600000) {
    this.fork = fork;
    this.script = script;
    this.timeoutMs = timeoutMs;
    this.child = null;
    this.pending = null;
    this.nextId = 0;
  }

  async start() {
    if (this.child) throw new Error('The instrument engine is already running.');
    const child = this.fork(this.script, [], { serviceName: 'StemBloom instrument engine', stdio: 'ignore' });
    this.child = child;
    child.on('message', (message) => {
      if (this.child !== child || !this.pending || message?.id !== this.pending.id) return;
      const request = this.pending;
      this.pending = null;
      clearTimeout(request.timer);
      if (!message.ok) {
        const detail = typeof message.error === 'string' ? message.error.slice(0, 500) : 'Unknown error';
        console.warn(`Native instrument engine: ${detail}`);
        request.reject(new Error('The faster instrument engine could not complete the request.')); return;
      }
      try {
        if (request.type === 'run') validateInstrumentSamples(message.samples, INSTRUMENT_OUTPUT_SAMPLES, false);
        request.resolve(request.type === 'run' ? message.samples : true);
      } catch (error) { request.reject(error); }
    });
    child.once('exit', () => {
      if (this.child !== child) return;
      this.child = null;
      this.rejectPending(new Error('The faster instrument engine stopped unexpectedly.'));
    });
    child.on('error', () => { if (this.child === child) this.stop(); });
    try { return await this.request('init'); }
    catch (error) { if (this.child === child) this.stop(); throw error; }
  }

  run(samples) {
    validateInstrumentSamples(samples, INSTRUMENT_INPUT_SAMPLES);
    return this.request('run', samples);
  }

  request(type, samples) {
    const child = this.child;
    if (!child) return Promise.reject(new Error('The instrument engine is not running.'));
    if (this.pending) return Promise.reject(new Error('The instrument engine is busy.'));
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.stop(), this.timeoutMs);
      timer.unref?.();
      this.pending = { id, type, resolve, reject, timer };
      try { child.postMessage({ id, type, samples }); }
      catch (error) { this.rejectPending(error); }
    });
  }

  rejectPending(error) {
    const request = this.pending;
    if (!request) return;
    this.pending = null;
    clearTimeout(request.timer);
    request.reject(error);
  }

  stop() {
    const child = this.child;
    this.child = null;
    this.rejectPending(new Error('The instrument engine was stopped.'));
    if (child) child.kill();
  }
}
module.exports = { NativeInstrumentService };
