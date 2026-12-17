/* Run a Node-based Windows CI step with a useful failure annotation. GPL-2.0-or-later. */
'use strict';
const { spawn } = require('node:child_process');

const args = process.argv.slice(2);
if (!args.length) { console.error('A Node script is required.'); process.exit(2); }
const child = spawn(process.execPath, args, { cwd: process.cwd(), env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
let tail = '';
for (const [source, destination] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
  source.on('data', (chunk) => {
    destination.write(chunk);
    tail = (tail + chunk.toString('utf8')).slice(-6000);
  });
}
child.once('error', (error) => { tail = `${tail}\n${error.message}`.slice(-6000); });
child.once('close', (code, signal) => {
  if (code === 0) return;
  if (process.env.GITHUB_ACTIONS === 'true') {
    // GitHub workflow commands require escaping percent signs and newlines.
    const message = (tail || `Process failed${signal ? `: ${signal}` : ''}.`).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
    console.log(`::error title=KeyBloom CI step failed::${message}`);
  }
  process.exitCode = Number.isInteger(code) && code > 0 ? code : 1;
});
