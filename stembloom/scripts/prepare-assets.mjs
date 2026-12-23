/* Prepare only the local WebAssembly files used by the CPU backend. MIT. */
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const model = join(root, 'public', 'models', 'scnet-f192.onnx');
let bytes;
try { bytes = await readFile(model); }
catch { throw new Error('The local SCNet model is missing. Run npm run fetch:model first.'); }
if (bytes.length !== 11378033 || createHash('sha256').update(bytes).digest('hex') !== '1d584543f01b9a4e7e315e8cd6a526dacd46a605fddb5c9b79de04c8f5745d65') {
  throw new Error('The local SCNet model failed verification. Run npm run fetch:model again.');
}
const output = join(root, 'public', 'runtime');
await mkdir(output, { recursive: true });
for (const file of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) {
  await copyFile(join(root, 'node_modules', 'onnxruntime-web', 'dist', file), join(output, file));
}
console.log('Local AI model and ONNX Runtime files are ready.');
