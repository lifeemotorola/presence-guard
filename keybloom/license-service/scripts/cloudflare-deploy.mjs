/* Git-connected Cloudflare deployment for the KeyBloom license service. GPL-2.0-or-later. */
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const wrangler = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const defaultConfigFile = join(root, '.wrangler', 'keybloom-git-config.json');

export function createCloudflareConfig(env = process.env) {
  const databaseId = (env.KEYBLOOM_D1_DATABASE_ID || '').trim();
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(databaseId) ||
      /^0{8}-(?:0{4}-){3}0{12}$/.test(databaseId)) {
    throw new Error('Set the Cloudflare build variable KEYBLOOM_D1_DATABASE_ID to the UUID of your existing KeyBloom D1 database.');
  }
  const namespaceId = (env.KEYBLOOM_RATE_LIMIT_NAMESPACE_ID || '1001').trim();
  if (!/^[1-9][0-9]{0,17}$/.test(namespaceId)) {
    throw new Error('KEYBLOOM_RATE_LIMIT_NAMESPACE_ID must be a positive integer unique to your Cloudflare account.');
  }
  // Workers Builds supplies the name of the connected Worker; matching it here
  // avoids Wrangler proposing an unnecessary config-name change on each build.
  const workerName = env.WRANGLER_CI_OVERRIDE_NAME || 'keybloom-license';
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(workerName)) {
    throw new Error('The connected Cloudflare Worker name is invalid.');
  }
  return {
    name: workerName,
    main: join(root, 'src', 'index.mjs'),
    compatibility_date: '2026-01-01',
    workers_dev: true,
    // Version URLs must not expose a version with the production database.
    preview_urls: false,
    d1_databases: [{
      binding: 'DB',
      database_name: 'keybloom-licenses',
      database_id: databaseId,
      migrations_dir: join(root, 'migrations'),
    }],
    ratelimits: [{
      name: 'RATE_LIMITER',
      namespace_id: namespaceId,
      simple: { limit: 120, period: 60 },
    }],
  };
}

export function assertSafeBuild(env = process.env) {
  if (env.CF_PAGES) {
    throw new Error('KeyBloom licensing must be deployed as a Cloudflare Worker, not a Pages project.');
  }
  if (env.WORKERS_CI && env.WORKERS_CI_BRANCH !== 'main') {
    throw new Error('KeyBloom production licensing can only be deployed from main. Disable preview builds or use a separate Worker and database.');
  }
}

function executeWrangler(args, env) {
  const result = spawnSync(process.execPath, [wrangler, ...args], { cwd: root, env, stdio: 'inherit' });
  if (result.error) throw new Error(`Could not start Wrangler: ${result.error.message}`);
  if (result.status !== 0) {
    const stage = args[0] === 'd1' ? 'D1 migration' : 'Worker deployment';
    throw new Error(`${stage} failed (${result.signal ? `signal ${result.signal}` : `exit ${result.status}`}).`);
  }
}

export async function deployCloudflare({
  env = process.env, dryRun = false, configFile = defaultConfigFile, runWrangler = executeWrangler,
} = {}) {
  assertSafeBuild(env);
  const config = createCloudflareConfig(env);
  await mkdir(dirname(configFile), { recursive: true });
  // Contains resource identifiers only: ADMIN_TOKEN is a separate Worker secret.
  await writeFile(configFile, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  if (dryRun) {
    await runWrangler(['deploy', '--dry-run', '--config', configFile], env);
    return;
  }
  // Use the configured binding, not a guessed database name, and never create
  // or replace the database. A failed migration must stop the deployment.
  await runWrangler(['d1', 'migrations', 'apply', 'DB', '--remote', '--config', configFile], env);
  await runWrangler(['deploy', '--config', configFile], env);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2);
  try {
    if (args.length > 1 || (args.length === 1 && args[0] !== '--dry-run')) {
      throw new Error('Usage: npm run deploy:cloudflare [-- --dry-run]');
    }
    await deployCloudflare({ dryRun: args[0] === '--dry-run' });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
