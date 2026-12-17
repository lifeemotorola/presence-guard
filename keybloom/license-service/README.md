# KeyBloom license service — operator guide

This directory contains a Cloudflare Worker and D1 database for KeyBloom 1.4.
**It is not deployed by this repository.** A Cloudflare account, a deployed
HTTPS origin, and a release built with that origin are required before trials
or registration work. A build without an origin is deliberately locked and is
for testing only. Do not distribute that build as a usable product.

## Policy and operation

- The first successful trial check starts a **30-day, full-feature** trial for
  that Windows computer. The server records the start time and decides expiry.
  Internet access is required to start the trial and each time the app opens.
- A key can be active on **one computer**. Activation and each subsequent app
  launch require the service to be reachable. There is no offline grace period
  at startup; a later connection loss does not end an already validated session.
  A trial that expires during a practice lets the user finish that practice
  before showing the activation screen. Progress is never erased by expiration.
- Keys do not expire automatically. An operator may revoke a key or reset its
  device binding. Customers can release an active key in **Settings → License
  & trial** before moving computers. If the old computer is lost or Windows is
  reinstalled, verify ownership out of band before resetting the binding.
- The Windows machine GUID is hashed locally with an application-specific
  prefix; only the resulting identifier is sent. The service records that hash,
  trial start time, license-key hash, issuance time, revocation and binding.
  Cloudflare and its logs may also see network metadata such as IP addresses.
  The key itself is sent over HTTPS; the database stores only its SHA-256 hash.
  No lesson results, passages, or imported files are sent to the service.
- This is practical license enforcement, not tamper-proof DRM: the desktop
  source is GPL-2.0-or-later, a modified client or cloned Windows identifier
  can bypass it, and reinstalling Windows may change the identifier. Plan
  support, privacy notices, retention, backups and fraud handling accordingly.
- There is **no sales, payment, email-delivery, subscription or customer
  database**. Issue and deliver keys through a separate secure process.

## Deploy to Cloudflare

Use a stable custom hostname you control if possible: the service origin is
embedded in each release. Keep old origins operational during a migration, or
existing users will need to install a new build manually. Do not put tokens,
customer keys, `.dev.vars`, a database dump, or a real `wrangler.toml` into Git.

1. Install Node.js 22 and sign into Wrangler on the operator's computer:

   ```sh
   cd keybloom/license-service
   npm ci
   npx wrangler login
   npx wrangler d1 create keybloom-licenses
   ```

2. Copy `wrangler.toml.example` to `wrangler.toml`. Replace the example
   `database_id` with the ID returned by Cloudflare. Choose a numeric
   `namespace_id` unique to your Cloudflare account for the rate-limit binding.
   Configure a custom domain in Cloudflare if desired. Do not use the example
   database ID or a testing endpoint for a release.
3. Generate a random admin token of at least 32 characters (32 random bytes
   encoded as hex is a good choice), store it in a password manager, and set
   the same value as a **Worker secret**:

   ```sh
   npx wrangler secret put ADMIN_TOKEN
   npx wrangler d1 migrations apply keybloom-licenses --remote
   npx wrangler deploy
   ```

   Enter the token into Wrangler's prompt; never put it in the source or tell
   it to an assistant. The D1 migration must be applied before the service can
   become healthy. A deployment is not a database backup.
4. Check `https://YOUR-HOST/health` on the deployed origin. It must return JSON
   with `status: "ready"`, `service: "keybloom-license"`, and `api: 1`. HTTPS
   redirects, paths, ports other than 443, and IP-address origins are rejected
   by the app. Set the GitHub Actions **repository variable**
   `KEYBLOOM_LICENSE_ORIGIN` to the public origin, for example
   `https://license.your-domain.com` (no path or trailing credentials). The
   origin is public; **do not put the admin token in this variable**.
5. Run the **KeyBloom** workflow on `main`. It checks the deployed health
   endpoint and runs the Windows integration tests before uploading release-
   eligible artifacts. With no origin, the workflow labels its output
   `keybloom-testing-only-windows-x64` and does not publish an installer/feed.
   The Creator Toolkit publisher can then publish the portable ZIP and the
   same-run installer, blockmap and `keybloom.yml` feed. Verify the successful
   Actions runs and public release assets; a workflow configuration alone does
   not publish anything.

For a manual Windows release build, set `KEYBLOOM_LICENSE_ORIGIN` and
`KEYBLOOM_REQUIRE_LICENSE_SERVICE=1`, run
`node scripts/check-license-service.cjs`, `npm run package:win`, then
`npm run package:installer` from `keybloom/`. Publish only verified artifacts
from a trusted build. The installed edition checks for updates at startup and
periodically; downloads and restart/install always require user approval.

## Issue and administer keys

On a trusted operator computer, set `KEYBLOOM_LICENSE_ORIGIN` and
`KEYBLOOM_ADMIN_TOKEN` in the environment, without putting secrets in shell
history. For example, in PowerShell, read the token securely:

```powershell
$env:KEYBLOOM_LICENSE_ORIGIN = 'https://license.your-domain.com'
$secret = Read-Host 'Worker admin token' -AsSecureString
$env:KEYBLOOM_ADMIN_TOKEN = [System.Net.NetworkCredential]::new('', $secret).Password
npm run manage -- issue
```

The new key is printed **once**. Save it securely and deliver it to the
customer through a suitable secure channel. It cannot be recovered from D1.
To reset a binding or revoke a key, first obtain the key securely and set
`KEYBLOOM_LICENSE_KEY` (for example with `Read-Host`), then run:

```powershell
npm run manage -- reset
npm run manage -- revoke
Remove-Item Env:KEYBLOOM_ADMIN_TOKEN, Env:KEYBLOOM_LICENSE_KEY -ErrorAction SilentlyContinue
```

A reset releases the current binding; revoke permanently disables the key.
Both require the original key. Keep appropriate protected records and an
ownership-verification process; the service cannot look up customers or
recover lost keys. Rotate the admin secret if exposed. Anyone with this token
can issue or revoke keys, so restrict operator access and protect the admin
routes with suitable Cloudflare WAF/network rules. The built-in Cloudflare rate
limit is approximate and per location, not a globally strict security boundary.
Monitor availability and abuse, configure D1 backups/recovery and retention,
and test the restore procedure before selling licenses.

## Local tests

```sh
npm ci
npm test
npm run test:runtime
```

The runtime test uses a temporary local D1 database and a test-only secret; it
does not deploy or issue production keys. Wrangler's local state is separate
from production. For manual local development, copy the example configuration,
set a local-only `ADMIN_TOKEN` in ignored `.dev.vars`, apply migrations with
`--local`, and run `npm run dev`. Never copy a real production token into a
committed file.
