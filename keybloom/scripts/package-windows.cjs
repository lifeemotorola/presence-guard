/* KeyBloom package script. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');
const { packager } = require('@electron/packager');
const { validateOrigin } = require('../desktop/license.cjs');
const { stageRelease } = require('./stage-release.cjs');
const { version } = require('../package.json');

(async () => {
  const root = path.resolve(__dirname, '..');
  const configured = process.env.KEYBLOOM_LICENSE_ORIGIN || '';
  if (!configured && process.env.KEYBLOOM_REQUIRE_LICENSE_SERVICE === '1') throw new Error('Set KEYBLOOM_LICENSE_ORIGIN to the deployed service before building a release.');
  const origin = configured ? validateOrigin(configured, { production: true }) : null;
  if (!origin) console.warn('No license service configured: this build is for testing only and cannot start a trial or activate.');
  const output = await packager({
    dir: root,
    out: path.join(root, 'out'),
    overwrite: true,
    name: 'KeyBloom',
    executableName: 'KeyBloom',
    platform: 'win32',
    arch: 'x64',
    asar: true,
    prune: true,
    icon: path.join(root, 'app', 'assets', 'icon.ico'),
    appVersion: version,
    appCopyright: 'Copyright © 2026 Emmanuel Suah',
    win32metadata: {
      CompanyName: 'Emmanuel Suah',
      FileDescription: 'KeyBloom — your typing studio',
      ProductName: 'KeyBloom',
      InternalName: 'KeyBloom',
      OriginalFilename: 'KeyBloom.exe',
    },
    ignore: [/^\/(out|test-results|tests|scripts|license-service|license-generator)(\/|$)/],
    afterCopy: [async ({ buildPath }) => {
      await fs.writeFile(path.join(buildPath, 'desktop', 'runtime-config.json'), `${JSON.stringify({ licenseOrigin: origin })}\n`);
    }],
  });
  for (const folder of output) await stageRelease(root, folder);
  console.log('Packaged:', output.join(', '));
})().catch((error) => { console.error(error); process.exitCode = 1; });
