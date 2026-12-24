import { createReadStream, existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { createBrotliDecompress } from 'node:zlib';
import { createServer } from 'vite';
const require = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export async function browserOptions() {
  process.env.LANG ||= 'C.UTF-8'; process.env.LC_ALL ||= 'C.UTF-8';
  if (process.env.CHROMIUM_PATH) return { executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'], headless: true };
  if (process.platform === 'linux') {
    const folder = join(tmpdir(), 'zipbloom-chromium-libs');
    if (!existsSync(join(folder, 'lib', 'libnss3.so'))) {
      await mkdir(folder, { recursive: true });
      const packageRoot = resolve(dirname(require.resolve('@sparticuz/chromium')), '../..');
      await pipeline(createReadStream(join(packageRoot, 'bin', 'al2023.tar.br')), createBrotliDecompress(), require('tar-fs').extract(folder));
    }
    process.env.LD_LIBRARY_PATH = [join(folder, 'lib'), process.env.LD_LIBRARY_PATH].filter(Boolean).join(':');
  }
  const { default: chromium } = await import('@sparticuz/chromium');
  return { executablePath: await chromium.executablePath(), args: chromium.args.filter((arg) => !['--disable-web-security', '--allow-running-insecure-content'].includes(arg)), headless: true };
}
export async function testServer() {
  const server = await createServer({ root, configFile: join(root, 'vite.config.js'), logLevel: 'silent', server: { host: '127.0.0.1', port: 0, strictPort: false } });
  await server.listen(); return { server, url: `http://127.0.0.1:${server.httpServer.address().port}/` };
}
