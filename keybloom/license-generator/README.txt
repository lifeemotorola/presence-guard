KEYBLOOM LICENSE GENERATOR — PRIVATE OWNER TOOL

This is a separate Windows application for the KeyBloom operator. It does not
contain a token and is not needed by customers. The source and GitHub Actions
artifacts may be public: security depends on keeping ADMIN_TOKEN secret, not on
hiding this tool. Windows 10/11 with .NET Framework 4.7.2 or newer and an
internet connection are required.

1. Extract the archive and open KeyBloom-License-Generator.exe.
2. Enter your own deployed service origin (for example, your workers.dev HTTPS
   address), without /health or any other path. Verify the hostname carefully.
3. Enter the same ADMIN_TOKEN you configured as a Worker runtime secret.
4. Select Generate license key. The service creates and registers the key;
   each key can be active on one computer at a time.
5. Copy the key and save it securely before closing. The service stores a hash,
   not the original key, so it cannot recover a lost key.

If a request fails after issuance starts, a key may already have been created
without being displayed. The tool never retries automatically; generating
again creates a different key. No customer details, payments, or automatic key
delivery are included. Verify a customer's ownership before resetting keys.

The tool does not save the admin token or issued keys to disk. They exist in
memory while the window is open; copying a key places it on the Windows
clipboard. The token is a powerful private credential: never share it with a
customer, paste it into chat, or store it in a source repository. Use only your
own trusted service address. The initial health check is not proof that a
service belongs to you. If the token is exposed, rotate the Worker secret.

This executable is unsigned and may cause a Windows reputation warning.
SHA256SUMS.txt can detect accidental corruption, but cannot establish publisher
authenticity by itself. Obtain the tool from a trusted source.

SOURCE: the complete generator source, build script, test fixture, required
Worker source and GPL license are included under SOURCE. To rebuild on Windows,
install Node.js 22.19 or newer and run in PowerShell:

  cd SOURCE\keybloom\license-generator
  .\build.ps1

The build creates a separate executable under keybloom\out\license-generator
and tests it against a temporary local Worker/D1 fixture; it does not contact
or modify your real Cloudflare service.
