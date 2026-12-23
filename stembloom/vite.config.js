import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Avoid including unused GPU/WebGL runtimes and their much larger WASM files.
// Both the page build and the separately bundled worker use this adapter.
const wasmOnly = () => ({
  name: 'stembloom-wasm-only', enforce: 'pre',
  resolveId(source, importer) {
    if (source === '#ort' && importer?.replaceAll('\\', '/').includes('/@audio/neural-runtime/')) return fileURLToPath(new URL('./src/wasm-only-runtime.js', import.meta.url));
    return null;
  },
});
export default defineConfig({
  base: './',
  plugins: [wasmOnly()],
  resolve: { conditions: ['onnxruntime-web-use-extern-wasm'] },
  worker: { format: 'es', plugins: () => [wasmOnly()] },
  server: { host: '0.0.0.0', allowedHosts: true },
  preview: { host: '0.0.0.0', allowedHosts: true },
  build: { target: 'es2022' },
});
