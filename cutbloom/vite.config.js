import { defineConfig } from 'vite';
import { createReadStream, existsSync, lstatSync, mkdirSync, readFileSync, copyFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';

const root = dirname(fileURLToPath(import.meta.url));
const assets = join(root, 'node_modules', '@imgly', 'background-removal-data', 'dist');
const resourceMap = JSON.parse(readFileSync(join(assets, 'resources.json'), 'utf8'));
// Include the detailed model and the CPU WebAssembly variants used by the app.
const required = Object.entries(resourceMap).filter(([name]) => name === '/models/medium' || [
  '/onnxruntime-web/ort-wasm.wasm', '/onnxruntime-web/ort-wasm-simd.wasm',
].includes(name));
const allowed = new Set(required.flatMap(([, entry]) => entry.chunks.map((chunk) => chunk.hash)));

// Make the exact application source available with the hosted build. Model and
// npm dependencies are reproducibly obtained with the included lockfile.
function sourceArchive() {
  const files = {};
  const add = (relative) => {
    const path = join(root, relative);
    const info = lstatSync(path);
    if (info.isSymbolicLink()) throw new Error(`Source archive cannot include symlinks: ${relative}`);
    if (info.isDirectory()) {
      for (const child of readdirSync(path).sort()) add(`${relative}/${child}`);
    } else if (info.isFile()) files[`cutbloom/${relative}`] = new Uint8Array(readFileSync(path));
  };
  for (const path of ['LICENSE.md', 'README.md', 'index.html', 'package.json', 'package-lock.json', 'vite.config.js', 'src', 'tests', 'public', 'windows']) add(path);
  return zipSync(files, { level: 0, mtime: new Date('2024-01-01T00:00:00Z') });
}

function localModelAssets() {
  return {
    name: 'cutbloom-local-model-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if ((req.url || '').split('?')[0] !== '/source.zip') { next(); return; }
        if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
        try {
          const archive = sourceArchive();
          res.setHeader('Content-Type', 'application/zip');
          res.setHeader('Content-Disposition', 'attachment; filename="cutbloom-source.zip"');
          res.setHeader('Content-Length', archive.length);
          res.end(req.method === 'HEAD' ? undefined : Buffer.from(archive));
        } catch (error) { next(error); }
      });
      server.middlewares.use('/ai-assets', (req, res, next) => {
        let name;
        try { name = decodeURIComponent((req.url || '').split('?')[0]).replace(/^\/+/, ''); }
        catch { res.writeHead(400); res.end(); return; }
        if (name !== 'resources.json' && !allowed.has(name)) { res.writeHead(404); res.end(); return; }
        const path = join(assets, name);
        if (!existsSync(path)) { next(); return; }
        res.setHeader('Content-Type', name === 'resources.json' ? 'application/json; charset=utf-8' : 'application/octet-stream');
        res.setHeader('Content-Length', statSync(path).size);
        res.setHeader('Cache-Control', name === 'resources.json' ? 'no-cache' : 'public, max-age=31536000, immutable');
        if (req.method === 'HEAD') { res.end(); return; }
        if (req.method !== 'GET') { res.writeHead(405); res.end(); return; }
        createReadStream(path).on('error', next).pipe(res);
      });
    },
    writeBundle() {
      const output = join(root, 'dist', 'ai-assets');
      mkdirSync(output, { recursive: true });
      copyFileSync(join(assets, 'resources.json'), join(output, 'resources.json'));
      for (const hash of allowed) copyFileSync(join(assets, hash), join(output, hash));
      writeFileSync(join(root, 'dist', 'source.zip'), sourceArchive());
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [localModelAssets()],
  server: { host: '0.0.0.0', allowedHosts: true },
  preview: { host: '0.0.0.0', allowedHosts: true },
  build: { target: 'es2020' },
});
