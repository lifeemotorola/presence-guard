/* Disposable local CPU-only ONNX engine. No network, file paths, or commands
 * are exposed through its bounded parent-process protocol. */
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { INSTRUMENT_WINDOW, INSTRUMENT_INPUT_SAMPLES, INSTRUMENT_OUTPUT_SAMPLES, validateInstrumentSamples } = require('./security.cjs');

const MODEL_BYTES = 217553438;
const MODEL_HASH = 'ae42375edd4cbe0e94844caa6f8a8525df73dbdde2522df7ffd4347ee0d34df1';
const MODEL_PATH = path.join(__dirname, '..', 'dist', 'models', 'mega53-five.onnx');
let session, ort, busy = false;

async function initialize() {
  if (session) throw new Error('Engine already initialized.');
  const model = await fs.readFile(MODEL_PATH);
  if (model.byteLength !== MODEL_BYTES || crypto.createHash('sha256').update(model).digest('hex') !== MODEL_HASH) throw new Error('Invalid local instrument model.');
  ort = require('onnxruntime-node');
  const available = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
  const threads = Math.max(1, Math.min(4, available || 1));
  session = await ort.InferenceSession.create(model, {
    executionProviders: ['cpu'], intraOpNumThreads: threads, interOpNumThreads: 1,
    enableCpuMemArena: false, enableMemPattern: false,
  });
  const input = session.inputMetadata[0], output = session.outputMetadata[0];
  if (session.inputMetadata.length !== 1 || input.name !== 'audio' || input.type !== 'float32' || input.shape.join(',') !== `1,2,${INSTRUMENT_WINDOW}` ||
      session.outputMetadata.length !== 1 || output.name !== 'stems' || output.type !== 'float32' || output.shape.join(',') !== `1,5,2,${INSTRUMENT_WINDOW}`) throw new Error('Unexpected instrument model contract.');
}

async function infer(samples) {
  if (!session) throw new Error('Engine is not initialized.');
  validateInstrumentSamples(samples, INSTRUMENT_INPUT_SAMPLES);
  const result = (await session.run({ audio: new ort.Tensor('float32', samples, [1, 2, INSTRUMENT_WINDOW]) })).stems;
  if (!result || result.type !== 'float32' || result.dims.join(',') !== `1,5,2,${INSTRUMENT_WINDOW}` || !(result.data instanceof Float32Array) || result.data.length !== INSTRUMENT_OUTPUT_SAMPLES) throw new Error('Unexpected instrument output.');
  // A compact buffer makes IPC bounded even if the runtime returns a view.
  const values = result.data;
  return values.byteOffset === 0 && values.buffer.byteLength === values.byteLength ? values : Float32Array.from(values);
}

if (!process.parentPort) throw new Error('The instrument engine requires its local parent process.');
process.parentPort.on('message', async ({ data }) => {
  const { id, type, samples } = data || {};
  if (!Number.isSafeInteger(id) || id < 1 || busy) return;
  busy = true;
  try {
    if (type === 'init') { await initialize(); process.parentPort.postMessage({ id, ok: true }); }
    else if (type === 'run') process.parentPort.postMessage({ id, ok: true, samples: await infer(samples) });
    else throw new Error('Unsupported operation.');
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 500) : 'Native engine failed.';
    process.parentPort.postMessage({ id, ok: false, error: message });
  } finally { busy = false; }
});
