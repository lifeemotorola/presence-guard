/* KeyBloom package checks. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const ROOT = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('the app has a local entry, stylesheet, scripts, icons and illustration', () => {
  const html = read('app/index.html');
  for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    if (match[1].startsWith('#')) continue;
    assert.ok(!/^[a-z]+:/i.test(match[1]), `remote resource: ${match[1]}`);
    assert.ok(fs.existsSync(path.join(ROOT, 'app', match[1])), `missing: ${match[1]}`);
  }
  assert.ok(html.indexOf('course.js') < html.indexOf('content.js'), 'course must load before the content module');
  assert.match(html, /src="course\.js"/);
  for (const file of ['app/assets/studio-illustration.jpg', 'app/assets/icon.ico', 'app/assets/icon.png', 'desktop/main.js', 'INSTALL.txt', 'STORY-CREDITS.txt']) {
    assert.ok(fs.existsSync(path.join(ROOT, file)), `missing: ${file}`);
  }
});

test('renderer policy denies connections and desktop host limits privileged access', () => {
  const html = read('app/index.html');
  const main = read('desktop/main.js');
  assert.match(html, /connect-src 'none'/);
  assert.match(html, /object-src 'none'/);
  assert.match(main, /nodeIntegration:\s*false/);
  assert.match(main, /contextIsolation:\s*true/);
  assert.match(main, /sandbox:\s*true/);
  assert.match(main, /setPermissionRequestHandler/);
  assert.match(main, /setWindowOpenHandler/);
  assert.match(main, /onBeforeRequest/);
});

test('Windows package has an explicit publisher and pinned dependencies', () => {
  const pkg = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(pkg.author, 'Emmanuel Suah');
  assert.equal(pkg.license, 'GPL-2.0-or-later');
  assert.equal(pkg.main, 'desktop/main.js');
  assert.equal(pkg.version, '1.4.0');
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  for (const [name, version] of Object.entries(pkg.devDependencies)) {
    assert.match(version, /^\d+\.\d+\.\d+$/);
    assert.equal(lock.packages[`node_modules/${name}`].version, version);
  }
  assert.match(read('scripts/package-windows.cjs'), /CompanyName:\s*'Emmanuel Suah'/);
});

test('package configuration embeds only the validated public origin and rejects an unconfigured release', () => {
  const buildPath = fs.mkdtempSync(path.join(os.tmpdir(), 'keybloom-config-'));
  fs.mkdirSync(path.join(buildPath, 'desktop'));
  try {
    // Intercept only the Electron download. Run the real package script and
    // afterCopy hook, then inspect the configuration that enters app.asar.
    const script = `
      const Module = require('node:module'), original = Module._load;
      Module._load = function(name, ...args) {
        if (name === '@electron/packager') return { packager: async (options) => {
          const ignored = (p) => options.ignore.some((pattern) => pattern.test(p));
          for (const p of ['/license-service/.dev.vars', '/license-service/wrangler.toml', '/license-generator/LicenseGenerator.cs', '/tests/example.js']) {
            if (!ignored(p)) throw new Error('Private or test source is not excluded: ' + p);
          }
          for (const p of ['/app/index.html', '/desktop/license.cjs']) {
            if (ignored(p)) throw new Error('Runtime source is excluded: ' + p);
          }
          // @electron/packager 20 passes a single hook-argument object.
          await options.afterCopy[0]({ buildPath: process.env.TEST_BUILD_PATH, electronVersion: '45.2.1', platform: 'win32', arch: 'x64' });
          return [];
        } };
        return original.call(this, name, ...args);
      };
      require('./scripts/package-windows.cjs');`;
    const environment = { ...process.env, TEST_BUILD_PATH: buildPath, KEYBLOOM_LICENSE_ORIGIN: 'https://keybloom-ci.example.workers.dev', KEYBLOOM_REQUIRE_LICENSE_SERVICE: '1', KEYBLOOM_ADMIN_TOKEN: 'never-embed-this-secret' };
    const result = spawnSync(process.execPath, ['-e', script], { cwd: ROOT, env: environment, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const config = fs.readFileSync(path.join(buildPath, 'desktop', 'runtime-config.json'), 'utf8');
    assert.deepEqual(JSON.parse(config), { licenseOrigin: 'https://keybloom-ci.example.workers.dev' });
    assert.doesNotMatch(config, /never-embed-this-secret/);
    const missing = spawnSync(process.execPath, ['-e', script], { cwd: ROOT, env: { ...environment, KEYBLOOM_LICENSE_ORIGIN: '' }, encoding: 'utf8' });
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /deployed service/);
  } finally { fs.rmSync(buildPath, { recursive: true, force: true }); }
});

test('Windows CI diagnostics retain the actual failure and exit status', () => {
  const runner = path.join(ROOT, 'scripts', 'ci-exec.cjs');
  const env = { ...process.env, GITHUB_ACTIONS: 'true' };
  const failed = spawnSync(process.execPath, [runner, '-e', "console.error('failure 100%'); process.exitCode = 7;"], { cwd: ROOT, env, encoding: 'utf8' });
  assert.equal(failed.status, 7);
  assert.match(failed.stderr, /failure 100%/);
  assert.match(failed.stdout, /::error title=KeyBloom CI step failed::failure 100%25%0A/);
  const passed = spawnSync(process.execPath, [runner, '-e', "console.log('ok')"], { cwd: ROOT, env, encoding: 'utf8' });
  assert.equal(passed.status, 0);
  assert.doesNotMatch(passed.stdout, /::error/);
});
