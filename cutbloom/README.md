# CutBloom

**by Emmanuel suah**

CutBloom is an independent, browser-based background remover and cutout
studio. The photo mode uses the BiRefNet Lite model locally; a classic IS-Net
mode is also available. **Smart auto** chooses between the photo model and a
full-resolution solid-background method designed to keep small, disconnected
marks such as lettering, stars, and fine lines. You can always choose the mode
manually. CutBloom is not affiliated with Canva and cannot guarantee perfect
results on every image.

## Use the online editor

Open [CutBloom online](https://lifeemotorola.github.io/presence-guard/cutbloom-live/).
Published changes appear when the page is opened or refreshed; a running tab
checks for a new version and offers an **Open update** button. The editor never
reloads silently: download your PNG before updating because work is kept only
in that browser tab. Site publication and caches can take a few minutes.

The online editor downloads static model files from unpkg.com when photo AI is
first used. That provider can see your network address and requested files;
selected photos are processed on your device and are **not uploaded** to it.
The pinned files are checked for corruption against their expected SHA-256
hashes before use. First use of detail AI downloads about **110 MB** of model
and WebAssembly files. Choosing classic AI may download a separate model.
Browser caching can avoid repeat downloads, but offline use of the online
editor is not guaranteed.

## Windows portable package

The Windows x64 ZIP contains `CutBloom.exe`, an offline editor, and both AI
models. Extract the entire ZIP and run `CutBloom.exe`. When the online editor is
available, this launcher opens it so that future published editor changes can
be used without reinstalling. If it is unavailable, the launcher opens its
included local copy: keep the launcher window open while using that copy.
You can deliberately use the local copy with `CutBloom.exe --offline`.

Older CutBloom ZIPs did not have the online-launch feature and need to be
replaced **once**. The launcher executable and bundled offline copy do not
self-update. The executable is unsigned; see `windows/README-WINDOWS.txt` for
requirements, privacy, and security details.

To build from source, install Go 1.25+ and Node.js, run `npm ci` and
`npm run build`, then run `node windows/package.mjs prepare`. From `windows/`,
build `go build -trimpath -o ../out/CutBloom/CutBloom.exe .`. Copy the Go
distribution's LICENSE and PATENTS to `out/CutBloom/GO-LICENSE.txt` and
`GO-PATENTS.txt`, then run `node windows/package.mjs hash`. The Windows
workflow tests the extracted package and verifies its checksum manifest.

## How to use CutBloom

1. Upload a JPG, PNG, or WebP, or drop a file onto the page. Smart auto starts
   removal. For a logo or lettering on a solid background, choose **Logo &
   text** and select **Remove background** if auto chose the photo model. Adjust
   tolerance and run removal again if necessary. For photographs, use **Photo
   · detail AI**; **Photo · classic AI** offers a different result.
2. Compare **Original** and **Cutout**. Paint with **Erase** or **Restore**,
   change brush size and softness, and use **Undo**, **Redo**, or **Reset**.
   Reset returns to the latest automatic mask. Ctrl/Cmd+Z undoes;
   Ctrl/Cmd+Shift+Z or Ctrl+Y redoes. To paint with a keyboard, focus the canvas,
   move with the arrow keys, and hold Space or Enter while moving. Hold Shift to
   move farther per keypress.
3. Choose a transparent or colored background, or upload your own background
   image. Background images stay on your device and are centered to cover the
   canvas. You can switch back to transparency, reuse the image, or clear it.
4. Choose an export size and optionally **Trim empty edges** with adjustable
   padding, then **Download PNG**. The default is the full original size. Trim
   includes every visible pixel, even faint or disconnected details; padding is
   limited to the original image bounds. A fully empty cutout keeps the full
   canvas. Smaller export sizes can soften tiny details. Canvas export does not
   preserve original file metadata, and animated images are flattened.

The solid-background method keeps disconnected details and works at the full
image resolution. It can also remove similarly colored parts of the subject;
a white feather against the same white background, for example, may be
indistinguishable from the background. Fine hair, transparent objects,
low-contrast edges, and complex scenes may need manual cleanup. Adjust
background tolerance or try another mode; neither method is perfect.

Both subject and background image files are limited to 20 MiB, 12 megapixels,
and 6,000 pixels on either side. Processing can take time and considerable
memory; very large images or the photo model can exceed memory on some devices.
Work is held in the browser tab:
download before refreshing, replacing an edited image, or opening an update.

## Run locally

You need Node.js 20.19+ (or a current Node 22 LTS), npm, and a modern browser
with Canvas, WebAssembly, `createImageBitmap`, Web Workers, and Web Crypto.
Chromium has been exercised by the automated browser tests; other browsers
and low-memory devices may behave differently.

```sh
cd cutbloom
npm ci
npm run dev
```

Open the local URL printed by Vite. The included cat sample is ready to edit
without loading a model. The app itself has no account, image-upload API, or
analytics. A person hosting a modified version is responsible for their own
server configuration, logging, and privacy practices.

## Build and publish

```sh
npm run build          # full self-contained static build in dist/
npm run preview
npm run build:online   # small, pinned-CDN GitHub Pages snapshot
npm run check:online   # verify that snapshot matches current source
```

For another host, deploy the **contents of `dist/`** from the ordinary build,
including `ai-assets/`, `fonts/`, `licenses/`, and `source.zip`, to the same
static origin. Relative URLs allow hosting at a root or subdirectory. Serve over
HTTPS (or localhost for local development), not `file://`. The host must serve
extensionless AI asset files as ordinary static files. A restrictive Content
Security Policy must allow the app's blob workers and WebAssembly.

The repository's existing GitHub Pages source is the `main` branch root. To
avoid changing or replacing the other sites, `build:online` generates a small
`cutbloom-live/` snapshot for that existing Pages deployment. It includes no
model weights; it downloads pinned, hash-verified model and runtime parts from
unpkg.com. The snapshot and matching source archive must be regenerated and
committed whenever CutBloom source changes. CI checks that the snapshot is not
stale. After a merge to `main`, GitHub Pages publishes it at the online URL.

Each build includes a downloadable archive of the exact application source,
license, notices, and build instructions; npm dependencies and model data are
obtained using the pinned lockfile rather than duplicated in the archive.

## Tests

```sh
npm test
npm run test:browser
npm run build:online
npm run test:online
npm run check:online
npm audit
```

The browser suite exercises the actual local photo model, graphic details,
editing, export, accessibility checks, privacy, and subdirectory deployment.
The online suite checks corrupt-model rejection, real inference, privacy, and
the safe-update prompt; it serves a local stand-in for the model CDN by
default. Set `CUTBLOOM_TEST_LIVE_CDN=1` to test the real CDN. After a main
push, the online workflow waits for Pages and smoke-tests the published site.
The `workflow_dispatch` option `deployed_only` runs that smoke test manually.
Set `CHROMIUM_PATH` to use an installed Chromium-compatible browser. Automated
accessibility checks do not establish full accessibility conformance.

## License and third-party components

The CutBloom application is distributed under **AGPL-3.0-only**; see
[LICENSE.md](LICENSE.md). BiRefNet Lite's 512-pixel FP16 ONNX export is MIT
licensed. IS-Net model assets come from IMG.LY's `@imgly/background-removal-data`
package, which is distributed under its AGPL license. IS-Net preprocessing was
adapted from IMG.LY's background-removal project; both models run with ONNX
Runtime Web. Font, model, dependency, attribution, and license details are in
[public/licenses/NOTICE.txt](public/licenses/NOTICE.txt). Review the relevant
licenses and source-distribution obligations before deploying a modified copy.
The bundled cat image is an AI-generated demonstration asset.
