/* Local four-stem separation. The song is never sent to a server. MIT. */
import separate from '@audio/neural-separate';
import { load as loadRuntime } from '@audio/neural-runtime';
import { blockStarts, blendBlock } from './separation-math.js';

const TARGETS = ['drums', 'bass', 'other', 'vocals'];
const MODEL_SIZE = 11378033;
const MODEL_HASH = '1d584543f01b9a4e7e315e8cd6a526dacd46a605fddb5c9b79de04c8f5745d65';
const MAX_SECONDS = 600;

async function loadModel(url) {
  const response = await fetch(url, { credentials: 'same-origin', cache: 'force-cache' });
  if (!response.ok) throw new Error('The local AI model is missing. Reinstall StemBloom or run the model setup.');
  const data = new Uint8Array(await response.arrayBuffer());
  if (data.byteLength !== MODEL_SIZE) throw new Error('The local AI model has an unexpected size. Reinstall StemBloom.');
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((x) => x.toString(16).padStart(2, '0')).join('');
  if (hash !== MODEL_HASH) throw new Error('The local AI model failed its integrity check. Reinstall StemBloom.');
  return data;
}

self.onmessage = async (event) => {
  const { left, right, sampleRate, modelURL, runtimeURL } = event.data || {};
  let session;
  try {
    if (!(left instanceof Float32Array) || !(right instanceof Float32Array) || left.length === 0 || left.length !== right.length || !Number.isFinite(sampleRate) || sampleRate < 8000 || sampleRate > 192000 || left.length > MAX_SECONDS * sampleRate) throw new Error('The audio data could not be read.');
    self.postMessage({ type: 'phase', phase: 'Preparing the AI model…' });
    const modelBytes = await loadModel(modelURL);
    const threads = self.crossOriginIsolated ? Math.min(4, Math.max(1, navigator.hardwareConcurrency || 1)) : 1;
    session = await loadRuntime(modelBytes, {
      backend: 'wasm', wasmPaths: runtimeURL, threads,
      sessionOptions: { enableCpuMemArena: false, enableMemPattern: false },
    });
    // The inference session is reused across blocks. The library calls free()
    // per separation, so the wrapper deliberately retains it until finally.
    const reusable = { ...session, free() {} };
    const length = left.length;
    const blockSize = Math.round(sampleRate * 30);
    const overlap = Math.round(sampleRate * 4);
    const starts = blockStarts(length, blockSize, overlap);
    const result = Object.fromEntries(TARGETS.map((name) => [name, [new Float32Array(length), new Float32Array(length)]]));
    self.postMessage({ type: 'phase', phase: 'Separating your song…' });
    for (let block = 0; block < starts.length; block++) {
      const start = starts[block], end = Math.min(length, start + blockSize);
      // Xpectrum's 192-frame SCNet export preserves the learned weights of the
      // 476-frame audiojs export, with a shorter inference window. Explicit
      // spectrogram settings match that graph; overlapping windows soften seams.
      const { stems } = await separate([left.subarray(start, end), right.subarray(start, end)], {
        sampleRate, targetRate: 44100,
        model: { url: modelBytes, targets: TARGETS },
        modelType: 'complex', n: 4096, hop: 1024, window: 'ones', normalized: true,
        frames: 192, segment: 191 * 1024, step: 0.75,
        device: 'wasm', session: async () => reusable,
        progress: ({ chunk, totalChunks }) => self.postMessage({
          type: 'progress', block: block + 1, totalBlocks: starts.length,
          chunk, totalChunks, ratio: (block + (chunk - 1) / totalChunks) / starts.length,
        }),
      });
      for (const name of TARGETS) {
        if (!Array.isArray(stems[name]) || stems[name].length !== 2 || stems[name].some((channel) => !(channel instanceof Float32Array) || channel.length !== end - start)) throw new Error('The AI model returned an unexpected result.');
        for (let c = 0; c < 2; c++) {
          const input = stems[name][c], output = result[name][c];
          for (let i = 0; i < input.length; i++) if (!Number.isFinite(input[i])) throw new Error('The AI model produced invalid audio. Try another file.');
          blendBlock(output, input, start, overlap, block === 0);
        }
      }
      self.postMessage({ type: 'progress', block: block + 1, totalBlocks: starts.length, ratio: (block + 1) / starts.length });
    }
    const transfer = TARGETS.flatMap((name) => result[name].map((channel) => channel.buffer));
    self.postMessage({ type: 'complete', stems: result, sampleRate }, transfer);
  } catch (error) {
    self.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'Separation failed.' });
  } finally { session?.free(); }
};
