# StemBloom

A local Windows music studio by Emmanuel Suah. StemBloom separates a mono or stereo song into **vocals, drums, bass, and other instruments**, lets you listen to and mix those parts, and exports 44.1 kHz, 16-bit WAV files. The optional instrumental export adds the three non-vocal stems. An experimental **Instrument focus** mode also estimates drums, piano, guitar, violin and flute individually.

## Use

Extract the complete Windows x64 portable package and run `StemBloom.exe`; keep its accompanying files in the same folder. Choose a song and a separation mode, select **Separate track**, and then play, mute, solo or export its stems. Exported stems are full-level, unmuted tracks; mixer settings are for playback. Export all chooses a folder and creates new filenames rather than overwriting existing files. A WAV whose peak would clip is reduced to prevent clipping, and the app reports that adjustment.

Supported inputs depend on Electron's audio decoder; MP3, WAV, FLAC, OGG, M4A/AAC and Opus are commonly supported. This version accepts files of at most **80 MB and 10 minutes**, in mono or stereo. Audio is converted to 44.1 kHz stereo for separation and export. AI separation is approximate; bleed and artifacts are possible. Processing is CPU-intensive, can take several minutes, and uses substantial RAM for longer tracks. An 8 GB or better computer is recommended; actual speed and memory use vary. Use only audio you have the rights to edit or share.

Instrument focus estimates five targets; it is **not instrument detection**. A target may contain other sounds, be quiet despite a real instrument, or produce output when that instrument is absent. Results overlap and do not form a complete reconstruction of the song; the app starts playback on the original so you can solo and check each estimate. A “low output” label only describes relative signal level, not presence or absence. This mode is experimental and can still take a long time. The Windows app uses a native local CPU engine when available and automatically falls back to the compatible WASM engine if it cannot start or stops working. Both use the same five-head graph, fixed 2.97-second windows and 50% overlap; results may differ slightly because of floating-point rounding. Speed and memory vary widely. No quality benchmark or minimum hardware guarantee is claimed.

StemBloom's model and runtimes are bundled. The Windows host blocks renderer network requests; the native inference process only reads the fixed local model and has no network functionality. **Audio is processed on the device, never uploaded, and no model is downloaded by the app.** The build process below does need internet access to retrieve dependencies and the verified model. The Windows binary is unsigned and may produce a SmartScreen warning; a checksum alone cannot prove its publisher or safety.

## Build and test

Requires Node.js 22.15 or later, npm, Python 3.11, and `onnx==1.17.0` for the instrument model conversion. The Windows build also needs the Electron Windows binary; the package script downloads it if it is not already cached. The project keeps generated model, WebAssembly, build output, and dependencies out of version control.

```sh
cd stembloom
npm ci
npm run fetch:model       # one-time build-time GitHub download; verifies both blobs and the model
python -m pip install onnx==1.17.0
npm run fetch:instruments # downloads 1.4 GB source, verifies it, keeps five heads (~218 MB)
npm run build             # prepares local WASM and builds the UI
npm test                  # audio/WAV, block blending, player and security tests
npm run test:browser      # UI, cancellation, playback, exports and accessibility (mock worker)
npm run test:ai           # real production-bundle SCNet inference on a synthetic signal
npm run package:win       # out/StemBloom-win32-x64/; unsigned portable app
npm run test:desktop      # runs the packaged app on Windows, including real inference
```

`ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci` is useful for tests that do not launch Electron. The project `.npmrc` skips optional ONNX Runtime CUDA downloads because StemBloom uses its CPU backend. Tests use a local Chromium supplied by `@sparticuz/chromium`, or set `CHROMIUM_PATH` to an installed Chromium/Chrome binary. `STEMBLOOM_MODEL_SOURCE=/path/to/model.onnx npm run fetch:model` can use a previously downloaded copy; it must match the pinned checksum. `STEMBLOOM_ELECTRON_ZIP_DIR` may point to a directory containing the official Electron ZIP for an offline packaging step. No build script publishes a release.

`STEMBLOOM_MEGA_SOURCE=/path/to/mvsep_mega_53.onnx npm run fetch:instruments` can use the already-downloaded, pinned full ONNX source. Conversion needs several GB of free RAM and disk. The full Windows package requires both verified models. For source development, `npm run build` can run without the instrument model; in that case Instrument focus is visibly unavailable and the four-stem path still works.

The workflow `.github/workflows/stembloom-windows.yml` tests the real model and packaged Windows app, then uploads an unsigned, temporary Actions artifact. It does not publish a release or installer.

## Model provenance and limits

The included compact SCNet graph comes from Xpectrum commit `33f3296c8366276b2d66141e977b5b626869a617`. Xpectrum modified audiojs's ONNX/int8 conversion of the SCNet checkpoint to use a 192-frame input. StemBloom verifies and combines the two pinned gzip fragments and checks the resulting model's SHA-256 `1d584543f01b9a4e7e315e8cd6a526dacd46a605fddb5c9b79de04c8f5745d65`. The runtime uses `@audio/neural-separate` and ONNX Runtime Web, in a worker with bounded overlapping processing blocks. The modified graph is not byte-identical to the original 476-frame export, and this project does not claim a formal quality benchmark.

Instrument focus uses a five-head subset of MVSep Mega 53, converted to waveform ONNX by [intersect-stem-models v0.2.0](https://github.com/tucktuckg00se/intersect-stem-models/releases/tag/v0.2.0). The build verifies the 1,415,950,413-byte source SHA-256 `d3b1c838303a44cffdb7358c536ec99ebf8ded1f1c34075144c413839b40101a`, retains the original drums, piano, guitar, violin, and flute heads, and verifies the resulting 217,553,438-byte graph SHA-256 `ae42375edd4cbe0e94844caa6f8a8525df73dbdde2522df7ffd4347ee0d34df1`. The [model author released the weights under MIT](https://github.com/ZFTurbo/Music-Source-Separation-Training/issues/245), but states that he does not hold copyright to all training audio. This project has not resolved those rights; review them before redistribution or commercial use. See `public/licenses/MEGA53-NOTICES.txt`.

The SCNet author has confirmed MIT redistribution for released and converted weights ([discussion](https://github.com/starrytong/SCNet/issues/35)); see the bundled third-party notices. The source checkpoint is associated with MUSDB18-HQ, and questions about underlying training-data rights have not been independently resolved. Review those implications before commercial or public distribution. The app itself does not include any songs.

Third-party attribution and licenses are in `public/licenses/` and `public/fonts/`; the Windows package also includes Electron/Chromium notices. StemBloom's own source is MIT-licensed; see `LICENSE`.
