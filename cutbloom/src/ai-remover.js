// On-device BiRefNet Lite and IS-Net inference using ONNX Runtime Web.
// IS-Net preprocessing is adapted from @imgly/background-removal 1.4.5,
// Copyright IMG.LY GmbH. AGPL-3.0-only; see public/licenses/NOTICE.txt.
const MAX_MODEL_BYTES = 100 * 1024 * 1024;
const IMG_LY_CDN = 'https://unpkg.com/@imgly/background-removal-data@1.4.5/dist/';
const BIREFNET_CDN = 'https://unpkg.com/icun-pin-birefnet-lite@1.0.0/';
let enginePromise = null;
let activeSession = null;

function hasSimd() {
  return WebAssembly.validate(new Uint8Array([
    0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0,
    10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
  ]));
}

function chunkUrl(key, chunk, index, base) {
  if (!__CUTBLOOM_ONLINE__) return new URL(chunk.hash, base);
  if (key === '/models/birefnet-lite') {
    const expected = `model/onnx/model_fp16.onnx.part-${String(index).padStart(3, '0')}.bin`;
    if (chunk.modelPath !== expected) throw new Error('AI model part path is invalid.');
    return new URL(expected, BIREFNET_CDN);
  }
  return new URL(chunk.hash, IMG_LY_CDN);
}

async function loadResource(key, base, onProgress) {
  const manifestResponse = await fetch(new URL('resources.json', base), { credentials: 'same-origin', cache: 'no-cache' });
  if (!manifestResponse.ok) throw new Error('AI resource manifest is unavailable.');
  const manifest = await manifestResponse.json();
  const entry = manifest[key];
  if (!entry || !Number.isSafeInteger(entry.size) || entry.size < 1 || entry.size > MAX_MODEL_BYTES ||
      !Array.isArray(entry.chunks) || entry.chunks.length < 1 || entry.chunks.length > 32) {
    throw new Error('AI resource manifest is invalid.');
  }
  if (!globalThis.crypto?.subtle) throw new Error('A secure browser context is required for AI file verification.');
  let downloaded = 0;
  let expectedOffset = 0;
  const chunks = entry.chunks.map((chunk, index) => {
    const [start, end] = chunk.offsets || [];
    if (!/^[a-f0-9]{64}$/.test(chunk.hash || '') || start !== expectedOffset || !Number.isSafeInteger(end) || end <= start || end - start > 8 * 1024 * 1024) {
      throw new Error('AI resource chunks are invalid.');
    }
    expectedOffset = end;
    return { hash: chunk.hash, size: end - start, url: chunkUrl(key, chunk, index, base) };
  });
  if (expectedOffset !== entry.size) throw new Error('AI resource size is invalid.');
  const parts = new Array(chunks.length);
  let next = 0;
  const download = async () => {
    while (next < chunks.length) {
      const index = next++;
      const { hash, size, url } = chunks[index];
      const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', mode: 'cors' });
      if (!response.ok) throw new Error('AI model download failed.');
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength !== size) throw new Error('AI model download was incomplete.');
      const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
      if (digest !== hash) throw new Error('AI model file failed its integrity check.');
      parts[index] = bytes;
      downloaded += size;
      onProgress(`fetch:${key}`, downloaded, entry.size);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, chunks.length) }, download));
  return new Blob(parts, { type: entry.mime || 'application/octet-stream' });
}

async function createEngine(base, onProgress) {
  const ort = await import('onnxruntime-web');
  const simd = hasSimd();
  const wasmName = simd ? 'ort-wasm-simd.wasm' : 'ort-wasm.wasm';
  const wasm = await loadResource(`/onnxruntime-web/${wasmName}`, base, onProgress);
  const wasmUrl = URL.createObjectURL(wasm);
  // One worker avoids requiring cross-origin isolation and bounds CPU usage.
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.simd = simd;
  ort.env.wasm.proxy = true;
  ort.env.wasm.wasmPaths = { [wasmName]: wasmUrl };
  return { ort, wasmUrl };
}

async function getSession(kind, base, onProgress) {
  if (activeSession?.kind === kind) return activeSession;
  if (activeSession) {
    try { await activeSession.session.release(); } finally { activeSession = null; }
  }
  const key = kind === 'classic' ? '/models/medium' : '/models/birefnet-lite';
  const model = await loadResource(key, base, onProgress);
  if (!enginePromise) enginePromise = createEngine(base, onProgress).catch((error) => { enginePromise = null; throw error; });
  const { ort } = await enginePromise;
  const session = await ort.InferenceSession.create(await model.arrayBuffer(), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  activeSession = { kind, ort, session };
  return activeSession;
}

export async function segmentImage(file, { publicPath, kind = 'photo', onProgress = () => {} }) {
  if (!['photo', 'classic'].includes(kind)) throw new Error('Unknown AI model.');
  const { ort, session } = await getSession(kind, publicPath, onProgress);
  onProgress('compute:inference', 0, 1);
  let bitmap;
  try {
    const size = kind === 'classic' ? 1024 : 512;
    bitmap = await createImageBitmap(file);
    const inputCanvas = document.createElement('canvas');
    inputCanvas.width = size; inputCanvas.height = size;
    const inputContext = inputCanvas.getContext('2d', { willReadFrequently: true });
    inputContext.drawImage(bitmap, 0, 0, size, size);
    const pixels = inputContext.getImageData(0, 0, size, size).data;
    const count = size * size;
    const input = new Float32Array(count * 3);
    const mean = [0.485, 0.456, 0.406], deviation = [0.229, 0.224, 0.225];
    for (let i = 0; i < count; i++) for (let channel = 0; channel < 3; channel++) {
      input[i + channel * count] = kind === 'classic'
        ? (pixels[i * 4 + channel] - 128) / 256
        : (pixels[i * 4 + channel] / 255 - mean[channel]) / deviation[channel];
    }
    const inputName = kind === 'classic' ? 'input' : 'input_image';
    const output = await session.run({ [inputName]: new ort.Tensor('float32', input, [1, 3, size, size]) });
    const prediction = output[kind === 'classic' ? 'output' : 'output_image']?.data;
    if (!prediction || prediction.length !== count) throw new Error('AI model produced an invalid mask.');
    const mask = document.createElement('canvas');
    mask.width = size; mask.height = size;
    const maskContext = mask.getContext('2d', { willReadFrequently: true });
    const image = maskContext.createImageData(size, size);
    for (let i = 0; i < count; i++) {
      const offset = i * 4;
      image.data[offset] = image.data[offset + 1] = image.data[offset + 2] = 255;
      const value = kind === 'classic' ? prediction[i] : 1 / (1 + Math.exp(-prediction[i]));
      image.data[offset + 3] = Math.round(Math.max(0, Math.min(1, value)) * 255);
    }
    maskContext.putImageData(image, 0, 0);
    onProgress('compute:inference', 1, 1);
    return mask;
  } catch (error) {
    activeSession = null;
    try { await session.release(); } catch { /* Preserve the original error. */ }
    throw error;
  } finally { bitmap?.close(); }
}
