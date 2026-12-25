/* Probe a candidate separator without sending music anywhere. */
import { readFile } from 'node:fs/promises';
import * as ort from 'onnxruntime-web/wasm';

const emit = (title, value) => console.log(`::notice title=${title}::${JSON.stringify(value).replaceAll('%', '%25')}`);
const start = performance.now();
try {
  ort.env.wasm.numThreads = 1;
  const bytes = new Uint8Array(await readFile(process.argv[2]));
  const session = await ort.InferenceSession.create(bytes, {
    executionProviders: ['wasm'], enableCpuMemArena: false, enableMemPattern: false,
  });
  emit('Instrument WASM session', { inputs: session.inputMetadata, outputs: session.outputMetadata, seconds: (performance.now() - start) / 1000 });
  const feeds = {};
  for (const input of session.inputMetadata) {
    const shape = input.shape.map((v) => typeof v === 'number' && v > 0 ? v : 1);
    if (input.type !== 'float32') throw new Error(`Unexpected input type ${input.type}`);
    feeds[input.name] = new ort.Tensor('float32', new Float32Array(shape.reduce((a, b) => a * b, 1)), shape);
  }
  const inference = performance.now();
  const outputs = await session.run(feeds);
  const result = Object.fromEntries(Object.entries(outputs).map(([name, tensor]) => {
    let finite = true, peak = 0;
    for (const value of tensor.data) { if (!Number.isFinite(value)) finite = false; peak = Math.max(peak, Math.abs(value)); }
    return [name, { dims: tensor.dims, finite, peak }];
  }));
  emit('Instrument WASM inference', { seconds: (performance.now() - inference) / 1000, outputs: result });
  await session.release();
} catch (error) {
  emit('Instrument WASM error', String(error.stack || error));
  process.exitCode = 1;
}
