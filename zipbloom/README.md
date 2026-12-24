# ZipBloom

A local-first ZIP extractor with an archive preview, selection, search, known-password support, cancellation, and an adjustable output-size limit. The Windows x64 app uses zip.js for common ZIP methods and a bundled full 7-Zip engine for additional methods. The separate browser preview also extracts locally, without uploading archive contents.

## Windows portable app

Download the **zipbloom-windows-x64** artifact from a successful ZipBloom Windows workflow run, extract the artifact once, and run `ZipBloom.exe` from the resulting folder. Keep the other files alongside the executable. This build is **unsigned**, not an installer or a published release; Windows may show a warning.

1. Open a ZIP or drop it on the window. Standard `.z01`, `.z02`, …, `.zip` and `.zip.001`, `.002`, … volumes are detected alongside the chosen part. Keep all parts together.
2. Search or select the files and folders you want. Entries with unsafe names, links, or collisions are shown but blocked.
3. Choose a destination, enter the **known** password when needed, and extract. A new, non-overwriting folder is created under the destination. The app checks file sizes and ZIP checksums/authentication where available and stages extraction before publishing.
4. Use **Open extracted folder** when finished. File modification dates are preserved where possible.

The default output safety limit is 10 GiB; change it in **Advanced options** (up to 1,024 GiB). Archives are limited to 50,000 entries. A crash or forced shutdown can leave a `.zipbloom-*` temporary folder in the chosen destination. ZIPs can contain harmful executable files; extraction is not a malware scan.

ZIP formats vary: corrupt or incomplete archives, unsupported compression/encryption, encrypted central directories, missing volumes, or an unknown password can prevent extraction. There is no password recovery. In an archive needing the 7-Zip fallback, unsafe/colliding entries prevent fallback extraction because different engines may interpret names differently. Nested archives are extracted as files, not recursively unpacked.

## Browser preview

```sh
cd zipbloom
npm ci
npm run dev
```

The UI only loads static app assets from the server. Archive parsing, decompression, and password handling happen in the browser; the archive is not sent to the server. Select all volumes when opening a split archive. In supported browsers, **Save to** can request folder access and retain the directory structure. The browser stages in origin-private storage before copying to a new destination folder; quota and browser permissions apply. Without a folder selection, files are offered as individual browser downloads (folder hierarchy and empty directories cannot be preserved, and browsers may ask permission for multiple downloads). In-memory fallback is limited to 256 MiB and 100 individual downloads. The browser engine supports common Store, Deflate, and Deflate64 ZIP methods plus AES/ZipCrypto; the Windows app supports additional methods through 7-Zip. The browser cannot preserve original modification dates.

## Build and tests

Requires Node.js 22.15+ and npm. Electron packaging downloads the pinned Electron release. The Windows executable and bundled 7-Zip files are x64.

```sh
npm ci
npm test                # real extraction, passwords, paths, failures, split volumes, 7-Zip
npm run test:browser    # real browser extraction, folder output and accessibility
npm run build
npm run package:win     # unsigned folder in out/ZipBloom-win32-x64
node scripts/check-package.cjs
npm run test:desktop    # runs the actual packaged Windows app on Windows
```

The GitHub Actions workflow `.github/workflows/zipbloom-windows.yml` builds and tests the portable Windows package. 7-Zip 26.05 binary hashes are checked during packaging. Its upstream source archive and notices accompany the package; see `vendor/README.txt`. The binary package publisher states that the binaries come from official upstream releases; the packaging hash check does not independently reproduce that build.
