/* Verify a deployed KeyBloom license service before publishing. GPL-2.0-or-later. */
'use strict';
const https = require('node:https');
const { validateOrigin } = require('../desktop/license.cjs');
const origin = validateOrigin(process.env.KEYBLOOM_LICENSE_ORIGIN || '', { production: true });
const request = https.get(`${origin}/health`, { headers: { accept: 'application/json', 'user-agent': 'KeyBloom-release-check/1' } }, (response) => {
  let body = '', size = 0;
  response.on('data', (chunk) => { size += chunk.length; if (size > 4096) response.destroy(); else body += chunk; });
  response.on('end', () => {
    try {
      if (response.statusCode !== 200 || !/^application\/json(?:\s*;|\s*$)/i.test(response.headers['content-type'] || '')) throw new Error('bad status or content type');
      const data = JSON.parse(body);
      if (data.status !== 'ready' || data.service !== 'keybloom-license' || data.api !== 1) throw new Error('wrong service');
      console.log('The configured KeyBloom licensing service is ready.');
    } catch { console.error('The configured KeyBloom licensing service is not ready.'); process.exitCode = 1; }
  });
  response.on('error', () => { console.error('License service health check failed.'); process.exitCode = 1; });
});
request.setTimeout(15000, () => request.destroy(new Error('timeout')));
request.on('error', () => { console.error('License service health check failed.'); process.exitCode = 1; });
