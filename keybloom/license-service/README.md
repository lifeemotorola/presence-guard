# KeyBloom license service — operator guide

This directory contains a Cloudflare Worker and D1 database for KeyBloom 1.4.
Merging the source alone does not deploy it. A Cloudflare account, a deployed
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

### Option A: Cloudflare Workers Builds (GitHub)

Use a **Worker**, not a Pages project. The repository root has no `package.json`;
the project root must be set to the service directory below.

1. In Cloudflare **Storage & databases → D1**, create a database named
   `keybloom-licenses`. Copy its **database ID** (UUID); this is not an API
   token. If you already have a KeyBloom database, use its existing ID rather
   than creating a new one. Pointing at a different database would separate
   users from their existing trials and licenses.
2. In **Workers & Pages**, connect the Worker to this GitHub repository. In
   the Worker's **Settings → Builds**, configure:

   | Setting | Value |
   | --- | --- |
   | Production branch | `main` |
   | Root directory | `keybloom/license-service` |
   | Build command | `npm ci --include=dev` |
   | Deploy command | `npm run deploy:cloudflare` |
   | Preview builds | Disabled |

   The included `.node-version` selects Node.js 22.22.3. Under **Build
   variables and secrets**, add `KEYBLOOM_D1_DATABASE_ID` with the UUID from
   step 1. Optionally set `KEYBLOOM_RATE_LIMIT_NAMESPACE_ID` to a positive
   integer unique to your Cloudflare account; the default is `1001`. If another
   Worker already uses that ID, choose a different one. These are build
   variables, not the admin secret. Workers Builds supplies the connected
   Worker's name automatically.
3. Under the Worker's **Settings → Variables and Secrets**, add an encrypted
   **Worker secret** named `ADMIN_TOKEN`. Generate at least 32 random
   characters (32 random bytes encoded as hex is a good choice) and store the
   value in a password manager. Do not put it in a build variable, Git, or a
   chat. If the dashboard will only let you add the secret after the first
   deployment, deploy once, add it there, and deploy the secret change; the
   service deliberately returns 503 until it is configured.
4. The Workers Builds **API token** selected in **Settings → Builds** must
   have permission to deploy the Worker and **Account → D1 → Edit** to apply
   migrations. Add D1 permission to that token if Cloudflare reports a
   migration permission error; never paste the token into Git or chat.
5. Save and retry the production build. The deploy command generates an
   ignored Wrangler config using your database ID, applies pending D1
   migrations, then deploys the Worker. It never creates or replaces the
   database, and it stops if a migration fails. It refuses non-`main` Workers
   Builds and disables Worker version URLs; do not connect previews or staging
   to the production D1 database. Existing Worker runtime secrets are retained
   on later deployments.

**Production database changes happen before the new Worker is deployed.** Back
up D1 and review migrations for backwards compatibility; a Worker rollback
alone does not roll back database changes. Follow the release steps below after
the service is healthy.

### Option B: Deploy manually with Wrangler

1. Install Node.js 22.19 or later and sign into Wrangler on the operator's
   computer:

   ```sh
   cd keybloom/license-service
   npm ci
   npx wrangler login
   npx wrangler d1 create keybloom-licenses
   ```

   If a KeyBloom database already exists, keep using it instead of creating a
   new one.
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

### Complete the release after either deployment

1. Check `https://YOUR-HOST/health` on the deployed origin. It must return JSON
   with `status: "ready"`, `service: "keybloom-license"`, and `api: 1`. HTTPS
   redirects, paths, ports other than 443, and IP-address origins are rejected
   by the app. Set the GitHub Actions **repository variable**
   `KEYBLOOM_LICENSE_ORIGIN` to the public origin, for example
   `https://license.your-domain.com` (no path or trailing credentials). The
   origin is public; **do not put the admin token in this variable**.
2. Run the **KeyBloom** workflow on `main`. It checks the deployed health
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

### Windows license generator

The separate owner-only **KeyBloom License Generator** provides a graphical
way to issue keys. Download its Windows artifact from the trusted KeyBloom
workflow, extract it, and open `KeyBloom-License-Generator.exe` on a trusted
operator computer. Enter your own deployed HTTPS service origin and the same
`ADMIN_TOKEN` stored as the Worker secret, then select **Generate license
key**. Verify the hostname: the preflight health check is not proof that a
service belongs to you. The token is masked and is never saved by the tool.

Copy and store the key securely before closing or generating another: the
service stores only its hash and cannot recover it. If a request fails after
issuance has started, the service may already have created a key; the tool
will not retry automatically, and generating again creates a different key.
The tool does not sell, email, track customer identities, or distribute keys.
Do not include it in the customer-facing app. The source and workflow artifacts
may be public; security depends on keeping `ADMIN_TOKEN` secret, not on hiding
the generator. The executable is unsigned, and a checksum alone does not
establish publisher authenticity. Source and build instructions are included
with the artifact and in `keybloom/license-generator/`.

### Command-line administration

To issue, reset, or revoke a key from the command line, on a trusted operator
computer set `KEYBLOOM_LICENSE_ORIGIN` and `KEYBLOOM_ADMIN_TOKEN` in the
environment, without putting secrets in shell history. For example, in
PowerShell, read the token securely:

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
