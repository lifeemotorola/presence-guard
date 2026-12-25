/* Remote diagnostic only: run the verified five-head model on silence and a
 * small reproducible four-instrument mixture. Metrics are diagnostic, not
 * evidence of general separation quality or reliable presence detection. */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as ort from 'onnxruntime-web';

const [modelPath, wasmDir, fixtureDir] = process.argv.slice(2);
if (!modelPath || !wasmDir) throw new Error('Usage: probe-instrument-wasm.mjs MODEL WASM_DIR [FIXTURE_DIR]');
const started = performance.now();
const model = new Uint8Array(await readFile(modelPath));
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = `${wasmDir.replaceAll('\\', '/')}/`;
const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'], enableCpuMemArena: false, enableMemPattern: false });
const info = { inputs: session.inputMetadata, outputs: session.outputMetadata, seconds: (performance.now() - started) / 1000 };
console.log(`::notice title=Instrument WASM session::${JSON.stringify(info)}`);
const input = session.inputMetadata[0];
if (input.name !== 'audio' || input.type !== 'float32' || input.shape.join(',') !== '1,2,131072') throw new Error('Unexpected input');
const length = 131072;
const names = ['drums', 'piano', 'guitar', 'violin', 'flute'];
const run = async (label, audio) => {
  const inferenceStarted = performance.now();
  const output = (await session.run({ [input.name]: new ort.Tensor('float32', audio, [1, 2, length]) })).stems;
  if (!output || output.type !== 'float32' || output.dims.join(',') !== `1,5,2,${length}`) throw new Error('Unexpected output shape');
  let peak = 0, finite = true;
  for (const value of output.data) { finite &&= Number.isFinite(value); peak = Math.max(peak, Math.abs(value)); }
  if (!finite) throw new Error('Model returned non-finite audio');
  console.log(`::notice title=Instrument WASM ${label}::${JSON.stringify({ seconds: (performance.now() - inferenceStarted) / 1000, dims: output.dims, peak, memory: process.memoryUsage() })}`);
  return output.data;
};
const silence = await run('silence', new Float32Array(2 * length));
if (silence.some((value) => Math.abs(value) > 0.0001)) throw new Error('Unexpected output on silence');
if (fixtureDir) {
  const floatFile = async (name) => {
    const bytes = await readFile(join(fixtureDir, `${name}.f32`));
    if (bytes.length !== length * 4) throw new Error(`Unexpected fixture length: ${name}`);
    const values = new Float32Array(length);
    for (let i = 0; i < length; i++) values[i] = bytes.readFloatLE(i * 4);
    return values;
  };
  const sources = Object.fromEntries(await Promise.all(['piano', 'guitar', 'violin', 'flute'].map(async (name) => [name, await floatFile(name)])));
  const mixture = new Float32Array(2 * length);
  for (let i = 0; i < length; i++) {
    const sample = Object.values(sources).reduce((sum, channel) => sum + channel[i], 0);
    mixture[i] = sample; mixture[length + i] = sample;
  }
  const output = await run('mixture', mixture);
  const rms = (array) => Math.sqrt(array.reduce((sum, value) => sum + value * value, 0) / array.length);
  const corr = (a, b) => { let dot = 0, aa = 0, bb = 0; for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; aa += a[i] ** 2; bb += b[i] ** 2; } return dot / Math.sqrt(aa * bb) || 0; };
  const metrics = {};
  for (let index = 0; index < names.length; index++) {
    const name = names[index], estimate = output.subarray(index * 2 * length, index * 2 * length + length);
    metrics[name] = { rms: rms(estimate), correlations: Object.fromEntries(Object.entries(sources).map(([source, samples]) => [source, corr(estimate, samples)])) };
  }
  console.log(`::notice title=Instrument fixture metrics::${JSON.stringify(metrics)}`);
  await mkdir(join(fixtureDir, 'results'), { recursive: true });
  const wav = async (name, left, right) => {
    const data = Buffer.alloc(44 + length * 4);
    data.write('RIFF', 0); data.writeUInt32LE(data.length - 8, 4); data.write('WAVEfmt ', 8); data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(2, 22); data.writeUInt32LE(44100, 24); data.writeUInt32LE(44100 * 4, 28); data.writeUInt16LE(4, 32); data.writeUInt16LE(16, 34); data.write('data', 36); data.writeUInt32LE(length * 4, 40);
    for (let i = 0; i < length; i++) for (const [channel, samples] of [left, right].entries()) data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + (i * 2 + channel) * 2);
    await writeFile(join(fixtureDir, 'results', `${name}.wav`), data);
  };
  await wav('mixture', mixture.subarray(0, length), mixture.subarray(length));
  for (let index = 0; index < names.length; index++) await wav(names[index], output.subarray(index * 2 * length, (index * 2 + 1) * length), output.subarray((index * 2 + 1) * length, (index * 2 + 2) * length));
  await writeFile(join(fixtureDir, 'results', 'metrics.json'), JSON.stringify(metrics, null, 2));
}
await session.release();
