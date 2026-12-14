/* Forma Studio bundler. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const common = {
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['chrome125'],
  minify: true,
  legalComments: 'none',
};
// Bundle the worker and its WASM into a string in the renderer. A Blob worker
// can then start from Electron's file:// origin without a network request or a
// separately loaded worker file (which browsers reject from opaque origins).
const worker = await build({
  ...common,
  entryPoints: [resolve(root, 'app/solid-worker.js')],
  write: false,
  loader: { '.wasm': 'binary' },
  external: ['node:*'],
  define: { 'import.meta.url': '""' },
});
const workerSource = worker.outputFiles[0].text;
await build({
  ...common,
  entryPoints: [resolve(root, 'app/editor.js')],
  outfile: resolve(root, 'app/bundle.js'),
  plugins: [{
    name: 'embedded-solid-worker',
    setup(buildContext) {
      buildContext.onResolve({ filter: /^forma-solid-worker$/ }, () => ({ path: 'worker', namespace: 'forma-worker' }));
      buildContext.onLoad({ filter: /.*/, namespace: 'forma-worker' }, () => ({ contents: workerSource, loader: 'text' }));
    },
  }],
});
console.log('Built the offline Forma Studio renderer with its embedded solid worker.');
