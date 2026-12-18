/* Local-only real Worker/D1 fixture for the Windows generator tests. GPL-2.0-or-later. */
'use strict';
const { spawn } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { DatabaseSync } = require('node:sqlite');

const executable = process.argv[2];
if (!executable || process.argv.length !== 3) { console.error('A test executable path is required.'); process.exit(2); }

(async () => {
  const root = resolve(__dirname, '../..');
  const { handle } = await import(pathToFileURL(join(root, 'license-service/src/service.mjs')).href);
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(join(root, 'license-service/migrations/0001_license.sql'), 'utf8'));
  const binding = { prepare(sql) {
    let params = [];
    return { bind(...values) { params = values; return this; },
      async run() { const result = db.prepare(sql).run(...params); return { meta: { changes: Number(result.changes) } }; },
      async first() { return db.prepare(sql).get(...params) || null; },
    };
  } };
  const env = {
    DB: binding,
    RATE_LIMITER: { async limit() { return { success: true }; } },
    ADMIN_TOKEN: 'test-only-admin-token-never-use-in-production-123456',
  };
  const server = createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
      const request = new Request(`https://fixture.invalid${req.url}`, {
        method: req.method, headers,
        ...(req.method === 'GET' || req.method === 'HEAD' ? {} : { body: Buffer.concat(chunks) }),
      });
      const response = await handle(request, env);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      // Do not log request bodies or headers, even though this fixture uses test-only values.
      res.writeHead(500); res.end();
    }
  });
  await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done); });
  const address = `http://127.0.0.1:${server.address().port}/`;
  try {
    const code = await new Promise((done, fail) => {
      const child = spawn(executable, [], { env: { ...process.env, KEYBLOOM_TEST_FIXTURE_URL: address }, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
      const timer = setTimeout(() => { child.kill(); fail(new Error('Generator tests timed out.')); }, 90000);
      child.once('error', (error) => { clearTimeout(timer); fail(error); });
      child.once('exit', (status, signal) => { clearTimeout(timer); signal ? fail(new Error(`Generator tests stopped: ${signal}`)) : done(status); });
    });
    if (code !== 0) throw new Error(`Generator tests failed with exit code ${code}.`);
  } finally {
    await new Promise((done) => server.close(done));
    db.close();
  }
})().catch((error) => { console.error(error.message); process.exitCode = 1; });
