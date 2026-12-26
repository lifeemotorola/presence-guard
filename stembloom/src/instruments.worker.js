/* Local, approximate instrument estimates using the pruned MVSep Mega 53. */
import { load as loadRuntime } from '@audio/neural-runtime';
import { blockStarts, blendBlock, fillReflected } from './separation-math.js';
import { INSTRUMENT_STEMS, INSTRUMENT_MODEL_SIZE, INSTRUMENT_MODEL_HASH, INSTRUMENT_SAMPLE_RATE, INSTRUMENT_WINDOW, INSTRUMENT_OVERLAP } from './instrument-model.js';

async function loadModel(url) {
  const response = await fetch(url, { credentials: 'same-origin', cache: 'force-cache' });
  if (!response.ok) throw new Error('The instrument model is not installed. Reinstall StemBloom or prepare it when building from source.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength !== INSTRUMENT_MODEL_SIZE) throw new Error('The instrument model is missing or incomplete. Reinstall StemBloom.');
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((x) => x.toString(16).padStart(2, '0')).join('');
  if (hash !== INSTRUMENT_MODEL_HASH) throw new Error('The instrument model failed its integrity check. Reinstall StemBloom.');
  return bytes;
}

const requests = new Map();
let nextRequest = 0;
function nativeRequest(action, samples) {
  const id = ++nextRequest;
  return new Promise((resolve, reject) => {
    requests.set(id, { resolve, reject });
    try { self.postMessage({ type: 'native-request', id, action, samples }, samples ? [samples.buffer] : []); }
    catch (error) { requests.delete(id); reject(error); }
  });
}

async function separate(data) {
  const { left, right, sampleRate, modelURL, runtimeURL, nativeAvailable } = data || {};
  let session, nativeStarted = false, engine = 'wasm', result, failure;
  try {
    if (!(left instanceof Float32Array) || !(right instanceof Float32Array) || !left.length || left.length !== right.length || sampleRate !== INSTRUMENT_SAMPLE_RATE || left.length > sampleRate * 600) throw new Error('The audio data could not be read.');
    self.postMessage({ type: 'phase', phase: 'Preparing the instrument model…' });
    if (nativeAvailable) {
      try { await nativeRequest('start'); nativeStarted = true; engine = 'native'; }
      catch { await nativeRequest('stop').catch(() => {}); engine = 'wasm-fallback'; }
    }
    const prepareWasm = async () => {
      self.postMessage({ type: 'phase', phase: engine === 'wasm-fallback' ? 'Faster engine unavailable; preparing the compatible engine…' : 'Preparing the instrument model…' });
      const model = await loadModel(modelURL);
      const threads = self.crossOriginIsolated ? Math.min(4, Math.max(1, navigator.hardwareConcurrency || 1)) : 1;
      session = await loadRuntime(model, { backend: 'wasm', wasmPaths: runtimeURL, threads,
        sessionOptions: { enableCpuMemArena: false, enableMemPattern: false } });
      if (session.inputs.length !== 1 || session.inputs[0].name !== 'audio' || session.outputs.length !== 1 || session.outputs[0].name !== 'stems') throw new Error('The instrument model has an unexpected format.');
    };
    if (!nativeStarted) await prepareWasm();
    const starts = blockStarts(left.length, INSTRUMENT_WINDOW, INSTRUMENT_OVERLAP);
    result = Object.fromEntries(INSTRUMENT_STEMS.map((name) => [name, [new Float32Array(left.length), new Float32Array(left.length)]]));
    self.postMessage({ type: 'phase', phase: 'Estimating individual instruments…' });
    for (let block = 0; block < starts.length; block++) {
      const start = starts[block], count = Math.min(INSTRUMENT_WINDOW, left.length - start);
      const makeWindow = () => {
        const window = new Float32Array(2 * INSTRUMENT_WINDOW);
        fillReflected(window.subarray(0, INSTRUMENT_WINDOW), left, start, count);
        fillReflected(window.subarray(INSTRUMENT_WINDOW), right, start, count);
        return window;
      };
      let samples;
      if (nativeStarted) {
        try { samples = await nativeRequest('run', makeWindow()); }
        catch {
          await nativeRequest('stop').catch(() => {});
          nativeStarted = false; engine = 'wasm-fallback';
          await prepareWasm();
        }
      }
      if (!nativeStarted) {
        const stems = (await session.run({ audio: { type: 'float32', dims: [1, 2, INSTRUMENT_WINDOW], data: makeWindow() } })).stems;
        if (!stems || stems.type !== 'float32' || stems.dims.join(',') !== `1,${INSTRUMENT_STEMS.length},2,${INSTRUMENT_WINDOW}`) throw new Error('The instrument model returned an unexpected result.');
        samples = stems.data;
      }
      if (!(samples instanceof Float32Array) || samples.length !== INSTRUMENT_STEMS.length * 2 * INSTRUMENT_WINDOW) throw new Error('The instrument model returned an unexpected result.');
      for (let index = 0; index < INSTRUMENT_STEMS.length; index++) for (let channel = 0; channel < 2; channel++) {
        const from = (index * 2 + channel) * INSTRUMENT_WINDOW;
        const channelSamples = samples.subarray(from, from + count);
        for (let i = 0; i < channelSamples.length; i++) if (!Number.isFinite(channelSamples[i])) throw new Error('The instrument model produced invalid audio. Try another file.');
        blendBlock(result[INSTRUMENT_STEMS[index]][channel], channelSamples, start, INSTRUMENT_OVERLAP, block === 0);
      }
      self.postMessage({ type: 'progress', block: block + 1, totalBlocks: starts.length, ratio: (block + 1) / starts.length });
    }
  } catch (error) { failure = error; }
  finally {
    session?.free();
    if (nativeStarted) await nativeRequest('stop').catch(() => {});
  }
  if (failure) self.postMessage({ type: 'error', message: failure instanceof Error ? failure.message : 'Instrument separation failed.' });
  else self.postMessage({ type: 'complete', stems: result, sampleRate, engine }, INSTRUMENT_STEMS.flatMap((name) => result[name].map((channel) => channel.buffer)));
}

self.onmessage = ({ data }) => {
  if (data?.type === 'native-response') {
    const request = requests.get(data.id);
    if (request) { requests.delete(data.id); data.ok ? request.resolve(data.samples) : request.reject(new Error('The faster instrument engine is unavailable.')); }
    return;
  }
  void separate(data);
};
