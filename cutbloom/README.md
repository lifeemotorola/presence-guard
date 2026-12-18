# CutBloom

CutBloom is a small, independent browser-based background remover. It uses an
IS-Net model locally to make a cutout, then lets you refine the mask and export
a PNG. It is inspired by familiar background-removal workflows; it is not a
Canva product, and results are not guaranteed to match any other service.

## Windows portable package

The Windows x64 package contains `CutBloom.exe` and the browser app with its AI
model. Extract the entire ZIP, run `CutBloom.exe`, and leave its window open
while using the editor in Chrome or Edge. Closing the window stops the local
workspace. The executable is unsigned; see `windows/README-WINDOWS.txt` for
requirements, privacy, and security details. No installer or automatic updater
is included.

To build the portable package from source, install Go 1.25+ and Node.js, run
`npm ci` and `npm run build`, then run `node windows/package.mjs prepare`.
From `windows/`, build `go build -trimpath -o ../out/CutBloom/CutBloom.exe .`.
Copy the Go distribution's LICENSE and PATENTS to `out/CutBloom/GO-LICENSE.txt`
and `GO-PATENTS.txt`, then run `node windows/package.mjs hash`. The Windows
workflow tests the extracted package and verifies every file against its
checksum manifest.

## Try the web app locally

You need Node.js 20.19+ (or a current Node 22 LTS), npm, and a modern browser
with Canvas, WebAssembly, `createImageBitmap`, and blob-worker support.
Chromium has been exercised by the automated browser tests; other browsers
and low-memory devices may behave differently.

```sh
cd cutbloom
npm ci
npm run dev
```

Open the local URL printed by Vite. The included cat sample is ready to edit
without loading the model. Upload a JPG, PNG, or WebP and the app will start
removing its background automatically. You can also drop a file onto the page.

1. Compare **Original** and **Cutout**.
2. Paint with **Erase** or **Restore**, change brush size and softness, and use
   **Undo**, **Redo**, or **Reset**. Reset returns to the latest automatic mask.
   Ctrl/Cmd+Z undoes; Ctrl/Cmd+Shift+Z or Ctrl+Y redoes. To paint with a
   keyboard, focus the canvas, move with the arrow keys, and hold Space or
   Enter while moving. Hold Shift to move farther per keypress.
3. Choose a transparent, preset, or custom background and **Download PNG**.
   The PNG keeps the original image dimensions. Canvas export does not preserve
   original file metadata, and animated images are flattened.

Files are limited to 20 MiB, 12 megapixels, and 6,000 pixels on either side.
Very large images can still exceed the available memory on some devices.
Fine hair, transparent objects, similar-colored backgrounds, and complex
scenes may need manual cleanup or may not segment well. Work is held in the
browser tab: download before refreshing or replacing an edited image.

## Privacy and model download

The app processes the selected image in your browser and does not send it to a
server. The bundled sample and static app files come from the site hosting
CutBloom. In the hosted web app, the first automatic removal downloads
approximately **94 MiB (about 100 MB)** of model and WebAssembly files from that
same site; subsequent use may reuse the browser's cache and the loaded session.
The Windows portable package includes those files and serves them locally.
Processing can take time and considerable memory. The hosted version needs an
internet connection for the initial download; offline use is not guaranteed.

The app itself has no account, image-upload API, or analytics. A person
hosting a modified version is responsible for their own server configuration,
logging, and privacy practices.

## Build and deploy

```sh
npm run build
npm run preview
```

Deploy the **contents of `dist/`**, including `ai-assets/`, `fonts/`,
`licenses/`, and `source.zip`, to the same static origin. Relative URLs allow
hosting at a root or subdirectory. Serve over HTTPS (or localhost for local
development), not `file://`. The host must serve extensionless AI asset files
as ordinary static files. A restrictive Content Security Policy must allow the
app's blob workers and WebAssembly; test the deployed configuration before
sharing it. The build includes a downloadable archive of the app source,
license, notices, and build instructions; npm dependencies and model data are
obtained using the pinned lockfile rather than duplicated inside the archive.

## Tests

```sh
npm test
npm run test:browser
npm audit
```

The browser suite builds the production app and exercises upload, local model
inference, editing, export, accessibility checks, and a subdirectory deployment.
It uses the packaged headless Chromium on supported Linux systems. Set
`CHROMIUM_PATH` to use a different installed Chromium executable. Automated
accessibility checks do not establish full accessibility conformance.

## License and third-party components

The CutBloom application is distributed under **AGPL-3.0-only**; see
[LICENSE.md](LICENSE.md). The model assets come from IMG.LY's
`@imgly/background-removal-data` package, which is distributed under its AGPL
license. The inference implementation adapts preprocessing from IMG.LY's
background-removal project and runs the model with ONNX Runtime Web. Font,
model, dependency, attribution, and license details are in
[public/licenses/NOTICE.txt](public/licenses/NOTICE.txt). Review the relevant
licenses and source-distribution obligations before deploying a modified copy.
The bundled cat image is an AI-generated demonstration asset.
