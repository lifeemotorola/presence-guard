// Local IS-Net inference using ONNX Runtime Web. AGPL-3.0-only.
// Input/output processing is adapted from @imgly/background-removal 1.4.5,
// Copyright IMG.LY GmbH; see public/licenses/NOTICE.txt and LICENSE.md.
const SIZE = 1024;
const MAX_MODEL_BYTES = 100 * 1024 * 1024;
let sessionPromise = null;

function hasSimd() {
  return WebAssembly.validate(new Uint8Array([
    0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0,
    10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
  ]));
}

async function loadResource(key, base, onProgress) {
  const manifestResponse = await fetch(new URL('resources.json', base), { credentials: 'same-origin' });
  if (!manifestResponse.ok) throw new Error('AI resource manifest is unavailable.');
  const manifest = await manifestResponse.json();
  const entry = manifest[key];
  if (!entry || !Number.isSafeInteger(entry.size) || entry.size < 1 || entry.size > MAX_MODEL_BYTES ||
      !Array.isArray(entry.chunks) || entry.chunks.length < 1 || entry.chunks.length > 32) {
    throw new Error('AI resource manifest is invalid.');
  }
  let downloaded = 0;
  let expectedOffset = 0;
  const chunks = entry.chunks.map((chunk) => {
    const [start, end] = chunk.offsets || [];
    if (!/^[a-f0-9]{64}$/.test(chunk.hash || '') || start !== expectedOffset || !Number.isSafeInteger(end) || end <= start || end - start > 4 * 1024 * 1024) {
      throw new Error('AI resource chunks are invalid.');
    }
    expectedOffset = end;
    return { hash: chunk.hash, size: end - start };
  });
  if (expectedOffset !== entry.size) throw new Error('AI resource size is invalid.');
  const parts = await Promise.all(chunks.map(async ({ hash, size }) => {
    const response = await fetch(new URL(hash, base), { credentials: 'same-origin' });
    if (!response.ok) throw new Error('AI model download failed.');
    const part = await response.blob();
    if (part.size !== size) throw new Error('AI model download was incomplete.');
    downloaded += size;
    onProgress(`fetch:${key}`, downloaded, entry.size);
    return part;
  }));
  return new Blob(parts, { type: entry.mime || 'application/octet-stream' });
}

async function createSession(base, onProgress) {
  const ort = await import('onnxruntime-web');
  const model = await loadResource('/models/medium', base, onProgress);
  const simd = hasSimd();
  const wasmName = simd ? 'ort-wasm-simd.wasm' : 'ort-wasm.wasm';
  const wasm = await loadResource(`/onnxruntime-web/${wasmName}`, base, onProgress);
  const wasmUrl = URL.createObjectURL(wasm);
  try {
    // One worker avoids requiring cross-origin isolation and bounds CPU usage.
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.simd = simd;
    ort.env.wasm.proxy = true;
    ort.env.wasm.wasmPaths = { [wasmName]: wasmUrl };
    const session = await ort.InferenceSession.create(await model.arrayBuffer(), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    return { ort, session, wasmUrl };
  } catch (error) {
    URL.revokeObjectURL(wasmUrl);
    throw error;
  }
}

function getSession(base, onProgress) {
  if (!sessionPromise) {
    sessionPromise = createSession(base, onProgress).catch((error) => { sessionPromise = null; throw error; });
  }
  return sessionPromise;
}

export async function segmentImage(file, { publicPath, onProgress = () => {} }) {
  const { ort, session, wasmUrl } = await getSession(publicPath, onProgress);
  onProgress('compute:inference', 0, 1);
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
    const inputCanvas = document.createElement('canvas');
    inputCanvas.width = SIZE; inputCanvas.height = SIZE;
    const inputContext = inputCanvas.getContext('2d', { willReadFrequently: true });
    inputContext.drawImage(bitmap, 0, 0, SIZE, SIZE);
    const pixels = inputContext.getImageData(0, 0, SIZE, SIZE).data;
    const count = SIZE * SIZE;
    const input = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      input[i] = (pixels[i * 4] - 128) / 256;
      input[i + count] = (pixels[i * 4 + 1] - 128) / 256;
      input[i + 2 * count] = (pixels[i * 4 + 2] - 128) / 256;
    }
    const output = await session.run({ input: new ort.Tensor('float32', input, [1, 3, SIZE, SIZE]) });
    const prediction = output.output?.data;
    if (!prediction || prediction.length !== count) throw new Error('AI model produced an invalid mask.');
    const mask = document.createElement('canvas');
    mask.width = SIZE; mask.height = SIZE;
    const maskContext = mask.getContext('2d', { willReadFrequently: true });
    const image = maskContext.createImageData(SIZE, SIZE);
    for (let i = 0; i < count; i++) {
      const offset = i * 4;
      image.data[offset] = 255; image.data[offset + 1] = 255; image.data[offset + 2] = 255;
      image.data[offset + 3] = Math.round(Math.max(0, Math.min(1, prediction[i])) * 255);
    }
    maskContext.putImageData(image, 0, 0);
    onProgress('compute:inference', 1, 1);
    return mask;
  } catch (error) {
    // A failed session should not poison all later attempts in this tab.
    sessionPromise = null;
    try { await session.release(); } catch { /* Preserve the original error. */ }
    URL.revokeObjectURL(wasmUrl);
    throw error;
  } finally { bitmap?.close(); }
}
