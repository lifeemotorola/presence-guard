/* Compare the same five-head ONNX model on native CPU and WASM. Diagnostic
 * only: numeric agreement does not establish separation quality. */
'use strict';
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const WINDOW = 131072;
const OUTPUT_LENGTH = 5 * 2 * WINDOW;
const root = path.resolve(__dirname, '..');
const [mode, modelPath, fixturePath, outputPath] = process.argv.slice(2);

async function run(engine) {
  const ort = engine === 'native' ? require('onnxruntime-node') : require('onnxruntime-web');
  if (engine === 'wasm') {
    ort.env.wasm.numThreads = 2;
    ort.env.wasm.wasmPaths = pathToFileURL(`${path.join(root, 'node_modules', 'onnxruntime-web', 'dist')}${path.sep}`).href;
  }
  const model = fs.readFileSync(modelPath);
  const input = new Float32Array(2 * WINDOW);
  if (fixturePath === 'synthetic') {
    for (let i = 0; i < WINDOW; i++) {
      const t = i / 44100;
      input[i] = 0.14 * Math.sin(2 * Math.PI * 220 * t) + 0.07 * Math.sin(2 * Math.PI * 440 * t);
      input[WINDOW + i] = input[i] * 0.85;
    }
  } else {
    for (const name of ['piano', 'guitar', 'violin', 'flute']) {
      const bytes = fs.readFileSync(path.join(fixturePath, `${name}.f32`));
      assert.equal(bytes.length, WINDOW * 4);
      for (let i = 0; i < WINDOW; i++) {
        const sample = bytes.readFloatLE(i * 4);
        input[i] += sample;
        input[WINDOW + i] += sample;
      }
    }
  }
  const options = {
    executionProviders: [engine === 'native' ? 'cpu' : 'wasm'],
    enableCpuMemArena: false,
    enableMemPattern: false,
    ...(engine === 'native' ? { intraOpNumThreads: 2, interOpNumThreads: 1 } : {}),
  };
  const init = performance.now();
  const session = await ort.InferenceSession.create(model, options);
  const initSeconds = (performance.now() - init) / 1000;
  const times = [];
  let output;
  for (let attempt = 0; attempt < 2; attempt++) {
    const start = performance.now();
    output = (await session.run({ audio: new ort.Tensor('float32', input, [1, 2, WINDOW]) })).stems;
    times.push((performance.now() - start) / 1000);
    assert.deepEqual(output.dims, [1, 5, 2, WINDOW]);
    assert.equal(output.data.length, OUTPUT_LENGTH);
    for (const value of output.data) assert.ok(Number.isFinite(value), 'non-finite model output');
  }
  fs.writeFileSync(outputPath, Buffer.from(output.data.buffer, output.data.byteOffset, output.data.byteLength));
  const report = { engine, initSeconds, inferenceSeconds: times, rssBytes: process.memoryUsage().rss, inputs: session.inputMetadata, outputs: session.outputMetadata };
  await session.release();
  console.log(JSON.stringify(report));
}

async function main() {
  if (mode === 'native' || mode === 'wasm') return run(mode);
  if (mode !== 'compare' || !modelPath || !fixturePath) throw new Error('Usage: node benchmark-instrument-backends.cjs compare MODEL FIXTURE_DIR');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'stembloom-speed-'));
  try {
    const results = {};
    for (const engine of ['native', 'wasm']) {
      const destination = path.join(temp, `${engine}.f32`);
      const child = spawnSync(process.execPath, ['--max-old-space-size=6144', __filename, engine, modelPath, fixturePath, destination], { encoding: 'utf8', timeout: 480000, maxBuffer: 1024 * 1024 });
      if (child.error || child.status !== 0) throw new Error(`${engine} benchmark failed: ${child.error || child.stderr || child.stdout}`);
      results[engine] = JSON.parse(child.stdout.trim().split(/\r?\n/).at(-1));
    }
    const a = fs.readFileSync(path.join(temp, 'native.f32'));
    const b = fs.readFileSync(path.join(temp, 'wasm.f32'));
    assert.equal(a.length, OUTPUT_LENGTH * 4); assert.equal(b.length, a.length);
    let maxAbs = 0, errorEnergy = 0, referenceEnergy = 0;
    for (let i = 0; i < a.length; i += 4) {
      const av = a.readFloatLE(i), bv = b.readFloatLE(i), difference = av - bv;
      maxAbs = Math.max(maxAbs, Math.abs(difference));
      errorEnergy += difference * difference;
      referenceEnergy += bv * bv;
    }
    const report = { ...results, maxAbsDifference: maxAbs, rmsDifference: Math.sqrt(errorEnergy / OUTPUT_LENGTH), relativeRmsDifference: Math.sqrt(errorEnergy / referenceEnergy), warmSpeedup: results.wasm.inferenceSeconds[1] / results.native.inferenceSeconds[1] };
    console.log(`::notice title=Instrument CPU backend comparison::${JSON.stringify(report)}`);
    assert.ok(report.maxAbsDifference < 0.002 && report.relativeRmsDifference < 0.01, 'Native and WASM outputs differ beyond tolerance.');
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}
main().catch((error) => {
  console.error(error);
  if (process.env.GITHUB_ACTIONS === 'true') {
    const message = String(error.stack || error).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
    console.log(`::error title=Instrument backend comparison failed::${message}`);
  }
  process.exitCode = 1;
});
