/* Prepare only the local WebAssembly files used by the CPU backend. MIT. */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readFile, stat } from 'node:fs/promises';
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
// Instrument focus is optional during source development, but full Windows
// packages require it. Verify any model that is present before bundling.
const instrument = join(root, 'public', 'models', 'mega53-five.onnx');
try {
  const info = await stat(instrument);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(instrument)) hash.update(chunk);
  if (info.size !== 217553438 || hash.digest('hex') !== 'ae42375edd4cbe0e94844caa6f8a8525df73dbdde2522df7ffd4347ee0d34df1') throw new Error('The local instrument model failed verification. Run npm run fetch:instruments again.');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  console.warn('Instrument focus is unavailable in this build. Run npm run fetch:instruments to include it.');
}
const output = join(root, 'public', 'runtime');
await mkdir(output, { recursive: true });
for (const file of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) {
  await copyFile(join(root, 'node_modules', 'onnxruntime-web', 'dist', file), join(output, file));
}
console.log('Local AI model and ONNX Runtime files are ready.');
