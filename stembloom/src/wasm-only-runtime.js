// StemBloom intentionally ships only the local WebAssembly CPU backend.
// Adapter for @audio/neural-runtime's browser-side runtime selector.
export const isNode = false;
export const runtimes = { wasm: () => import('onnxruntime-web/wasm') };
