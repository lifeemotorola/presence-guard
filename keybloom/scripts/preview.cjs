/* Local browser preview for KeyBloom. GPL-2.0-or-later. */
'use strict';

const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs/promises');

const APP = path.resolve(__dirname, '..', 'app');
const BRIDGE = path.join(__dirname, 'preview-bridge.js');
const BANNER = path.join(__dirname, 'preview-banner.css');
const MIME = {
  '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.jpg': 'image/jpeg',
  '.png': 'image/png', '.ico': 'image/x-icon',
};

function createPreviewServer() {
  return http.createServer(async (request, response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    try {
      const route = decodeURIComponent(new URL(request.url, 'http://preview.invalid').pathname);
      let file, html = false;
      if (route === '/__keybloom_preview__/bridge.js') file = BRIDGE;
      else if (route === '/__keybloom_preview__/banner.css') file = BANNER;
      else {
        html = route === '/' || route === '/index.html';
        const candidate = path.resolve(APP, `.${html ? '/index.html' : route}`);
        if (!candidate.startsWith(`${APP}${path.sep}`)) { response.writeHead(404).end(); return; }
        file = await fs.realpath(candidate);
        if (!file.startsWith(`${APP}${path.sep}`)) { response.writeHead(404).end(); return; }
      }
      let content = await fs.readFile(file);
      if (html) {
        const entry = '<script src="ui.js" defer></script>';
        const source = content.toString('utf8');
        if (!source.includes(entry)) throw new Error('The KeyBloom renderer entry point changed.');
        content = Buffer.from(source.replace(entry, '<link rel="stylesheet" href="/__keybloom_preview__/banner.css">\n  <script src="/__keybloom_preview__/bridge.js" defer></script>\n  ' + entry));
      }
      response.writeHead(200, {
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Content-Length': content.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      });
      response.end(request.method === 'HEAD' ? undefined : content);
    } catch (error) {
      response.writeHead(error.code === 'ENOENT' || error.code === 'ENOTDIR' || error instanceof URIError ? 404 : 500).end();
    }
  });
}

if (require.main === module) {
  const value = process.env.PORT || '8787';
  if (!/^\d+$/.test(value) || Number(value) > 65535) throw new Error('PORT must be a number between 0 and 65535.');
  const server = createPreviewServer();
  server.listen(Number(value), '0.0.0.0', () => {
    console.log(`KeyBloom browser preview listening on 0.0.0.0:${server.address().port}. Licensing and updates are simulated.`);
  });
}

module.exports = { createPreviewServer };
