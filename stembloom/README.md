# StemBloom

A local Windows music studio by Emmanuel Suah. StemBloom separates a mono or stereo song into **vocals, drums, bass, and other instruments**, lets you listen to and mix those parts, and exports 44.1 kHz, 16-bit WAV files. The optional instrumental export adds the three non-vocal stems.

## Use

Extract the complete Windows x64 portable package and run `StemBloom.exe`; keep its accompanying files in the same folder. Choose a song, select **Separate track**, and then play, mute, solo or export its stems. Exported stems are full-level, unmuted tracks; mixer settings are for playback. Export all chooses a folder and creates new filenames rather than overwriting existing files. A WAV whose peak would clip is reduced to prevent clipping, and the app reports that adjustment.

Supported inputs depend on Electron's audio decoder; MP3, WAV, FLAC, OGG, M4A/AAC and Opus are commonly supported. This version accepts files of at most **80 MB and 10 minutes**, in mono or stereo. Audio is converted to 44.1 kHz stereo for separation and export. AI separation is approximate; bleed and artifacts are possible. Processing is CPU-intensive, can take several minutes, and uses substantial RAM for longer tracks. An 8 GB or better computer is recommended; actual speed and memory use vary. Use only audio you have the rights to edit or share.

StemBloom's model and runtime are bundled. The Windows host blocks network requests at runtime: **audio is processed on the device, never uploaded, and no model is downloaded by the app**. The build process below does need internet access to retrieve dependencies and the verified model. The Windows binary is unsigned and may produce a SmartScreen warning; a checksum alone cannot prove its publisher or safety.

## Build and test

Requires Node.js 22.15 or later and npm. The Windows build also needs the Electron Windows binary; the package script downloads it if it is not already cached. The project keeps generated model, WebAssembly, build output, and dependencies out of version control.

```sh
cd stembloom
npm ci
npm run fetch:model       # one-time build-time GitHub download; verifies both blobs and the model
npm run build             # prepares local WASM and builds the UI
npm test                  # audio/WAV, block blending, player and security tests
npm run test:browser      # UI, cancellation, playback, exports and accessibility (mock worker)
npm run test:ai           # real production-bundle SCNet inference on a synthetic signal
npm run package:win       # out/StemBloom-win32-x64/; unsigned portable app
npm run test:desktop      # runs the packaged app on Windows, including real inference
```

`ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci` is useful for tests that do not launch Electron. Tests use a local Chromium supplied by `@sparticuz/chromium`, or set `CHROMIUM_PATH` to an installed Chromium/Chrome binary. `STEMBLOOM_MODEL_SOURCE=/path/to/model.onnx npm run fetch:model` can use a previously downloaded copy; it must match the pinned checksum. `STEMBLOOM_ELECTRON_ZIP_DIR` may point to a directory containing the official Electron ZIP for an offline packaging step. No build script publishes a release.

The workflow `.github/workflows/stembloom-windows.yml` tests the real model and packaged Windows app, then uploads an unsigned, temporary Actions artifact. It does not publish a release or installer.

## Model provenance and limits

The included compact SCNet graph comes from Xpectrum commit `33f3296c8366276b2d66141e977b5b626869a617`. Xpectrum modified audiojs's ONNX/int8 conversion of the SCNet checkpoint to use a 192-frame input. StemBloom verifies and combines the two pinned gzip fragments and checks the resulting model's SHA-256 `1d584543f01b9a4e7e315e8cd6a526dacd46a605fddb5c9b79de04c8f5745d65`. The runtime uses `@audio/neural-separate` and ONNX Runtime Web, in a worker with bounded overlapping processing blocks. The modified graph is not byte-identical to the original 476-frame export, and this project does not claim a formal quality benchmark.

The SCNet author has confirmed MIT redistribution for released and converted weights ([discussion](https://github.com/starrytong/SCNet/issues/35)); see the bundled third-party notices. The source checkpoint is associated with MUSDB18-HQ, and questions about underlying training-data rights have not been independently resolved. Review those implications before commercial or public distribution. The app itself does not include any songs.

Third-party attribution and licenses are in `public/licenses/` and `public/fonts/`; the Windows package also includes Electron/Chromium notices. StemBloom's own source is MIT-licensed; see `LICENSE`.
