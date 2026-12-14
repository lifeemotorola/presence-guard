/* Forma Studio isolated solid worker. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
import createManifold from 'manifold-3d';
import wasmBinary from 'manifold-3d/manifold.wasm';
import { booleanSolid, splitSolid, bevelSolid, convexHull } from './solid.js';

// The WASM bytes are bundled locally. locateFile prevents the library from
// trying to discover a network URL; the app does not fetch a remote service.
let enginePromise;
function engine() {
  if (!enginePromise) enginePromise = createManifold({ wasmBinary, locateFile: () => 'embedded-manifold.wasm' }).then((module) => { module.setup(); return module; });
  return enginePromise;
}

self.addEventListener('message', async (event) => {
  try {
    const job = event.data, module = await engine();
    let result;
    if (job.kind === 'boolean') result = booleanSolid(module, job.targetMesh, job.operandMesh, job.targetTransform, job.operandTransform, job.operation);
    else if (job.kind === 'split') result = splitSolid(module, job.targetMesh, job.axis, job.offset);
    else if (job.kind === 'bevel') result = bevelSolid(module, job.targetMesh, job.width);
    else if (job.kind === 'hull') result = convexHull(module, job.targetMesh);
    else throw new Error('Unknown solid operation.');
    self.postMessage({ ok: true, result });
  } catch (error) {
    self.postMessage({ ok: false, error: error?.message || 'The solid operation failed.' });
  }
});
