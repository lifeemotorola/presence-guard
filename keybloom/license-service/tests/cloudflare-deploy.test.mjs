/* Git-connected Cloudflare deployment tests. GPL-2.0-or-later. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCloudflareConfig, deployCloudflare } from '../scripts/cloudflare-deploy.mjs';

const databaseId = '2f91ab9c-b7af-4904-9f18-a86e7eb30be7'; // Local-only test UUID.
const cloudflareEnv = { KEYBLOOM_D1_DATABASE_ID: databaseId, WORKERS_CI: '1', WORKERS_CI_BRANCH: 'main' };

async function tempConfig(t) {
  const folder = await mkdtemp(join(tmpdir(), 'keybloom-cloudflare-config-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  return join(folder, 'config.json');
}

test('Cloudflare config binds the existing database and rate limiter without copying secrets', () => {
  const config = createCloudflareConfig({ ...cloudflareEnv, ADMIN_TOKEN: 'never-put-a-secret-in-generated-config' });
  assert.equal(config.name, 'keybloom-license');
  assert.equal(config.workers_dev, true);
  assert.equal(config.preview_urls, false);
  assert.equal(config.d1_databases.length, 1);
  assert.equal(config.d1_databases[0].binding, 'DB');
  assert.equal(config.d1_databases[0].database_id, databaseId);
  assert.match(config.d1_databases[0].migrations_dir, /license-service[/\\]migrations$/);
  assert.deepEqual(config.ratelimits[0], { name: 'RATE_LIMITER', namespace_id: '1001', simple: { limit: 120, period: 60 } });
  assert.ok(!JSON.stringify(config).includes('never-put-a-secret'));
  assert.equal(createCloudflareConfig({ ...cloudflareEnv, KEYBLOOM_RATE_LIMIT_NAMESPACE_ID: ' 2509 ' }).ratelimits[0].namespace_id, '2509');
  assert.equal(createCloudflareConfig({ ...cloudflareEnv, WRANGLER_CI_OVERRIDE_NAME: 'my-connected-worker' }).name, 'my-connected-worker');
  assert.throws(() => createCloudflareConfig({ ...cloudflareEnv, WRANGLER_CI_OVERRIDE_NAME: '../bad-name' }), /Worker name/);
});

test('missing, placeholder and malformed database IDs or rate namespaces fail closed', () => {
  for (const value of ['', 'REPLACE_WITH_D1_DATABASE_ID', '00000000-0000-0000-0000-000000000000', 'bad-id']) {
    assert.throws(() => createCloudflareConfig({ KEYBLOOM_D1_DATABASE_ID: value }), /KEYBLOOM_D1_DATABASE_ID/);
  }
  for (const value of ['0', '-1', '1.5', 'abc', '9999999999999999999']) {
    assert.throws(() => createCloudflareConfig({ ...cloudflareEnv, KEYBLOOM_RATE_LIMIT_NAMESPACE_ID: value }), /KEYBLOOM_RATE_LIMIT_NAMESPACE_ID/);
  }
});

test('a production deployment applies tracked migrations before deploying the Worker', async (t) => {
  const configFile = await tempConfig(t), commands = [];
  await deployCloudflare({ env: cloudflareEnv, configFile, runWrangler: async (args, env) => { commands.push(args); assert.equal(env, cloudflareEnv); } });
  assert.deepEqual(commands, [
    ['d1', 'migrations', 'apply', 'DB', '--remote', '--config', configFile],
    ['deploy', '--config', configFile],
  ]);
  assert.equal(JSON.parse(await readFile(configFile, 'utf8')).d1_databases[0].database_id, databaseId);
});

test('a failed migration prevents deployment; dry-run never applies migrations', async (t) => {
  const configFile = await tempConfig(t), commands = [];
  await assert.rejects(deployCloudflare({ env: cloudflareEnv, configFile, runWrangler: async (args) => {
    commands.push(args);
    throw new Error('migration failed');
  } }), /migration failed/);
  assert.equal(commands.length, 1);
  assert.equal(commands[0][0], 'd1');
  commands.length = 0;
  await deployCloudflare({ env: cloudflareEnv, configFile, dryRun: true, runWrangler: async (args) => { commands.push(args); } });
  assert.deepEqual(commands, [['deploy', '--dry-run', '--config', configFile]]);
});

test('Cloudflare previews, missing branch and Pages fail before writing config or invoking Wrangler', async (t) => {
  const configFile = await tempConfig(t);
  for (const env of [
    { ...cloudflareEnv, WORKERS_CI_BRANCH: 'feature' },
    { ...cloudflareEnv, WORKERS_CI_BRANCH: '' },
    { ...cloudflareEnv, CF_PAGES: '1' },
  ]) {
    let invoked = false;
    await assert.rejects(deployCloudflare({ env, configFile, runWrangler: async () => { invoked = true; } }), /main|Pages/);
    assert.equal(invoked, false);
    await assert.rejects(readFile(configFile), { code: 'ENOENT' });
  }
});
