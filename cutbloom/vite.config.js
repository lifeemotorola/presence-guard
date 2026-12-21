import { defineConfig } from 'vite';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, lstatSync, mkdirSync, readFileSync, copyFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';

const root = dirname(fileURLToPath(import.meta.url));
const online = process.env.CUTBLOOM_ONLINE_BUILD === '1';
const imglyAssets = join(root, 'node_modules', '@imgly', 'background-removal-data', 'dist');
const modelPackage = join(root, 'node_modules', 'icun-pin-birefnet-lite');
const upstreamResources = JSON.parse(readFileSync(join(imglyAssets, 'resources.json'), 'utf8'));
const required = Object.entries(upstreamResources).filter(([name]) => name === '/models/medium' || [
  '/onnxruntime-web/ort-wasm.wasm', '/onnxruntime-web/ort-wasm-simd.wasm',
].includes(name));
const modelManifest = JSON.parse(readFileSync(join(modelPackage, 'manifest.json'), 'utf8'));
const model = modelManifest.files.find((file) => file.path === 'onnx/model_fp16.onnx');
// This is the hash of the pinned upstream model revision, not merely the
// third-party npm package's self-reported checksum.
const expectedModelHash = 'eff9216bb2f9d3f023d9c2b7196845a7485739ab1f231593633e4d2344ffc516';
if (!model || model.size !== 98484532 || model.sha256 !== expectedModelHash || model.parts.length !== 12) throw new Error('Unexpected BiRefNet model manifest.');
let offset = 0;
const modelChunks = model.parts.map((part, index) => {
  const expectedPath = `model/onnx/model_fp16.onnx.part-${String(index).padStart(3, '0')}.bin`;
  if (part.path !== expectedPath || !/^[a-f0-9]{64}$/.test(part.sha256) || !Number.isSafeInteger(part.size) || part.size < 1 || part.size > 8 * 1024 * 1024) throw new Error('Unexpected BiRefNet model part.');
  const chunk = { hash: part.sha256, offsets: [offset, offset + part.size], modelPath: part.path };
  offset += part.size;
  return chunk;
});
if (offset !== model.size) throw new Error('Unexpected BiRefNet model size.');
const resources = Object.fromEntries(required);
resources['/models/birefnet-lite'] = { size: model.size, mime: 'application/octet-stream', chunks: modelChunks };
const filesByHash = new Map(required.flatMap(([, entry]) => entry.chunks.map((chunk) => [chunk.hash, join(imglyAssets, chunk.hash)])));
for (const chunk of modelChunks) filesByHash.set(chunk.hash, join(modelPackage, chunk.modelPath));

// Make the exact application source available with each build. Model and npm
// dependencies are reproducibly obtained with the included lockfile.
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
  for (const path of ['LICENSE.md', 'README.md', 'index.html', 'package.json', 'package-lock.json', 'vite.config.js', 'src', 'tests', 'public', 'windows', 'scripts']) if (existsSync(join(root, path))) add(path);
  return zipSync(files, { level: 0, mtime: new Date('2024-01-01T00:00:00Z') });
}
const source = sourceArchive();
const buildId = createHash('sha256').update(source).digest('hex').slice(0, 24);
const resourceJson = JSON.stringify(resources, null, 2);

function verifyAssets() {
  const wholeModel = createHash('sha256');
  for (const [hash, path] of filesByHash) {
    const bytes = readFileSync(path);
    if (createHash('sha256').update(bytes).digest('hex') !== hash) throw new Error(`Model or runtime asset checksum failed: ${hash}`);
  }
  for (const part of modelChunks) wholeModel.update(readFileSync(filesByHash.get(part.hash)));
  if (wholeModel.digest('hex') !== expectedModelHash) throw new Error('BiRefNet model checksum failed.');
}

function localModelAssets() {
  return {
    name: 'cutbloom-model-assets',
    transformIndexHtml(html) {
      if (!online) return html;
      const csp = "default-src 'self'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; " +
        "style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data:; " +
        "connect-src 'self' blob: https://unpkg.com; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'";
      return html.replace('</head>', `<meta http-equiv="Content-Security-Policy" content="${csp}" />\n  </head>`);
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if ((req.url || '').split('?')[0] !== '/source.zip') { next(); return; }
        if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', 'attachment; filename="cutbloom-source.zip"');
        res.setHeader('Content-Length', source.length);
        res.end(req.method === 'HEAD' ? undefined : Buffer.from(source));
      });
      server.middlewares.use('/ai-assets', (req, res, next) => {
        let name;
        try { name = decodeURIComponent((req.url || '').split('?')[0]).replace(/^\/+/, ''); }
        catch { res.writeHead(400); res.end(); return; }
        if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
        if (name === 'resources.json') {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          res.end(req.method === 'HEAD' ? undefined : resourceJson);
          return;
        }
        const path = filesByHash.get(name);
        if (!path || !existsSync(path)) { res.writeHead(404); res.end(); return; }
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Length', statSync(path).size);
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        if (req.method === 'HEAD') { res.end(); return; }
        createReadStream(path).on('error', next).pipe(res);
      });
    },
    writeBundle() {
      verifyAssets();
      const output = join(root, 'dist', 'ai-assets');
      mkdirSync(output, { recursive: true });
      writeFileSync(join(output, 'resources.json'), resourceJson);
      // The live site uses pinned, integrity-checked npm CDN files instead of
      // committing hundreds of MB of model weights to the repository.
      if (!online) for (const [hash, path] of filesByHash) copyFileSync(path, join(output, hash));
      writeFileSync(join(root, 'dist', 'source.zip'), source);
      writeFileSync(join(root, 'dist', 'version.json'), `${JSON.stringify({ app: 'cutbloom', version: buildId })}\n`);
    },
  };
}

export default defineConfig({
  base: './',
  define: { __CUTBLOOM_ONLINE__: JSON.stringify(online), __CUTBLOOM_BUILD_ID__: JSON.stringify(buildId) },
  plugins: [localModelAssets()],
  server: { host: '0.0.0.0', allowedHosts: true },
  preview: { host: '0.0.0.0', allowedHosts: true },
  build: { target: 'es2020' },
});
