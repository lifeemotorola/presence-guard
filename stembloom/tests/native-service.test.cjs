'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { NativeInstrumentService } = require('../desktop/native-service.cjs');
const { INSTRUMENT_INPUT_SAMPLES, INSTRUMENT_OUTPUT_SAMPLES } = require('../desktop/security.cjs');

class FakeChild extends EventEmitter {
  constructor() { super(); this.requests = []; this.killed = false; }
  postMessage(message) { this.requests.push(message); }
  kill() { this.killed = true; return true; }
  respond(ok = true, samples) { this.emit('message', { id: this.requests.at(-1).id, ok, samples }); }
}

test('native service serializes requests, validates audio, and cancels immediately', async () => {
  const children = [];
  const service = new NativeInstrumentService(() => { const child = new FakeChild(); children.push(child); return child; }, 'fixed-script.cjs');
  const started = service.start(), child = children[0];
  assert.equal(child.requests[0].type, 'init');
  child.respond(); assert.equal(await started, true);
  assert.throws(() => service.run(new Float32Array(10)), /Invalid/);
  const input = new Float32Array(INSTRUMENT_INPUT_SAMPLES);
  const pending = service.run(input);
  assert.equal(child.requests[1].type, 'run');
  await assert.rejects(service.run(input), /busy/);
  const output = new Float32Array(INSTRUMENT_OUTPUT_SAMPLES);
  child.respond(true, output); assert.equal(await pending, output);
  const canceled = service.run(input);
  service.stop();
  await assert.rejects(canceled, /stopped/);
  assert.equal(child.killed, true);
  await assert.rejects(service.run(input), /not running/);
  // A late exit from a canceled child must not affect a new session.
  const restarted = service.start(), next = children[1];
  child.emit('exit', 0);
  next.respond(); assert.equal(await restarted, true);
  service.stop(); assert.equal(next.killed, true);
});

test('canceling startup cannot stop a newly started engine', async () => {
  const children = [], service = new NativeInstrumentService(() => { const child = new FakeChild(); children.push(child); return child; }, 'fixed-script.cjs');
  const first = service.start();
  service.stop();
  const second = service.start();
  await assert.rejects(first, /stopped/);
  assert.equal(children[1].killed, false);
  children[1].respond(); assert.equal(await second, true);
  service.stop();
});

test('native service reports malformed responses and failed startup', async () => {
  const child = new FakeChild(), service = new NativeInstrumentService(() => child, 'fixed-script.cjs');
  const started = service.start(); child.respond(); await started;
  const output = service.run(new Float32Array(INSTRUMENT_INPUT_SAMPLES));
  child.respond(true, new Float32Array(1));
  await assert.rejects(output, /Invalid/);
  service.stop();
  const failedChild = new FakeChild(), failed = new NativeInstrumentService(() => failedChild, 'fixed-script.cjs');
  const attempt = failed.start(); failedChild.respond(false);
  await assert.rejects(attempt, /could not complete/);
  assert.equal(failedChild.killed, true);
});
