/* Forma Studio packaged desktop test. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');

let phase = 'setup';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function eventually(check, label, timeout = 30000) {
  const until = Date.now() + timeout;
  let last;
  while (Date.now() < until) {
    try { last = await check(); if (last) return last; } catch { /* file may not exist yet */ }
    await wait(100);
  }
  throw new Error(`Timed out waiting for ${label}`);
}
async function commit(locator, value) { await locator.fill(String(value)); await locator.press('Tab'); }
async function readProject(file, predicate = () => true) {
  return eventually(async () => { const data = JSON.parse(await fs.readFile(file, 'utf8')); return predicate(data) ? data : null; }, path.basename(file));
}
async function waitStatus(page, text) {
  await page.waitForFunction((part) => document.querySelector('#status-text').textContent.includes(part), text, { timeout: 30000 });
}
async function installDialogSelections(desktop) {
  // Only the operating-system picker responses are stubbed. IPC, validation,
  // renderer state, atomic disk writes and exports use the packaged app.
  await desktop.evaluate(({ dialog }) => {
    const state = { savePath: null, openPath: null, confirm: 0, saves: [], opens: [], warnings: [] };
    globalThis.__formaTestDialogs = state;
    dialog.showSaveDialog = async (_window, options) => {
      state.saves.push({ title: options.title, defaultPath: options.defaultPath });
      const filePath = state.savePath; state.savePath = null;
      return filePath ? { canceled: false, filePath } : { canceled: true };
    };
    dialog.showOpenDialog = async (_window, options) => {
      state.opens.push({ title: options.title });
      const filePath = state.openPath; state.openPath = null;
      return filePath ? { canceled: false, filePaths: [filePath] } : { canceled: true, filePaths: [] };
    };
    dialog.showMessageBoxSync = (_window, options) => {
      state.warnings.push({ title: options.title, message: options.message });
      return state.confirm;
    };
  });
}
async function choose(desktop, key, value) {
  await desktop.evaluate((_electron, data) => { globalThis.__formaTestDialogs[data.key] = data.value; }, { key, value });
}
async function menuAction(page, button) {
  await page.locator('#file-menu summary').click();
  await page.locator(button).click();
}
async function exportAction(page, button) {
  await page.locator('.export-menu summary').click();
  await page.locator('.export-menu').locator(button).click();
}
async function launch(exe, env) {
  const desktop = await electron.launch({ executablePath: exe, env, timeout: 120000 });
  const page = await desktop.firstWindow({ timeout: 120000 });
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForLoadState('domcontentloaded');
  await page.locator('#viewport-canvas canvas').waitFor({ timeout: 60000 });
  assert.equal(await page.locator('#webgl-error').isVisible(), false, 'packaged app needs a working WebGL viewport');
  await installDialogSelections(desktop);
  return { desktop, page, errors };
}

(async () => {
  const exe = path.resolve(process.env.FORMA_EXE || path.join(__dirname, '..', 'out', 'FormaStudio-win32-x64', 'FormaStudio.exe'));
  await fs.access(exe);
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'forma-studio-test-'));
  const env = { ...process.env, FORMA_TEST_DATA_DIR: path.join(temp, 'profile'), FORMA_TEST_SOFTWARE_GL: '1' };
  const sceneA = path.join(temp, 'scene A.forma'), sceneB = path.join(temp, 'scene B.forma');
  const invalid = path.join(temp, 'invalid.forma'), large = path.join(temp, 'large.forma');
  const legacyFile = path.join(temp, 'legacy-v1.forma'), migratedFile = path.join(temp, 'migrated-v2.forma');
  const solidFile = path.join(temp, 'solid-split.forma');
  const glb = path.join(temp, 'snapshot.glb'), png = path.join(temp, 'viewport.png');
  let desktop;
  try {
    phase = 'launch and renderer security';
    let result = await launch(exe, env);
    ({ desktop } = result);
    let { page, errors } = result;
    const preferences = await desktop.evaluate(({ BrowserWindow }) => {
      const prefs = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences();
      return { sandbox: prefs.sandbox, contextIsolation: prefs.contextIsolation, nodeIntegration: prefs.nodeIntegration, webSecurity: prefs.webSecurity };
    });
    assert.deepEqual(preferences, { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true });
    assert.deepEqual(await page.evaluate(() => ({ require: typeof window.require, process: typeof window.process, bridge: typeof window.forma })),
      { require: 'undefined', process: 'undefined', bridge: 'object' });
    assert.equal(await page.evaluate(async () => { try { await fetch('https://github.com/'); return false; } catch { return true; } }), true, 'renderer must be offline');
    if (process.env.FORMA_SCREENSHOT) await page.screenshot({ path: process.env.FORMA_SCREENSHOT });

    // Build a scene, with array and actual keyframe interpolation.
    phase = 'edit scene, array and keyframes';
    await page.getByRole('button', { name: 'Cube', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Enable procedural array' }).check();
    await page.locator('#array-mode').selectOption('radial');
    await commit(page.locator('#array-count'), 4);
    await page.getByRole('button', { name: 'Add keyframe' }).click();
    await commit(page.getByRole('spinbutton', { name: 'Current frame' }), 24);
    await commit(page.getByRole('spinbutton', { name: 'Position X' }), 6);
    await commit(page.getByRole('spinbutton', { name: 'Current frame' }), 12);
    assert.equal(await page.getByRole('spinbutton', { name: 'Position X' }).inputValue(), '3');
    if (process.env.FORMA_FEATURE_SCREENSHOT) await page.screenshot({ path: process.env.FORMA_FEATURE_SCREENSHOT });

    phase = 'editable mesh operations';
    await page.getByRole('tab', { name: 'Model', exact: true }).click();
    await page.getByRole('button', { name: 'Edit mesh', exact: true }).click();
    assert.equal(await page.locator('#mesh-count').textContent(), '8 vertices · 6 faces');
    await commit(page.getByRole('spinbutton', { name: 'Face number' }), 2);
    await page.getByRole('button', { name: 'Extrude face' }).click();
    await page.getByRole('button', { name: 'Inset face' }).click();
    assert.equal(await page.locator('#mesh-count').textContent(), '16 vertices · 14 faces');
    await page.getByRole('button', { name: 'Subdivide mesh' }).click();
    assert.equal(await page.locator('#mesh-count').textContent(), '58 vertices · 56 faces');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await page.getByRole('button', { name: 'Vertex', exact: true }).click();
    await commit(page.getByRole('spinbutton', { name: 'Vertex number' }), 7);
    await commit(page.getByRole('spinbutton', { name: 'Vertex X' }), 1);
    await page.getByRole('checkbox', { name: 'Proportional vertex editing' }).check();
    await commit(page.getByRole('spinbutton', { name: /Influence radius/ }), 2);
    await page.getByLabel('Falloff').selectOption('linear');
    await commit(page.getByRole('spinbutton', { name: 'Vertex Y' }), 0.8);
    assert.equal(await page.getByRole('spinbutton', { name: 'Vertex Y' }).inputValue(), '0.8');
    await page.getByRole('checkbox', { name: 'Smooth mesh shading' }).check();
    await page.locator('#view-select').selectOption('bottom');
    assert.equal(await page.locator('#projection-toggle').getAttribute('aria-pressed'), 'true');
    await page.locator('#view-select').selectOption('front');
    assert.equal(await page.locator('#projection-toggle').textContent(), 'ORTHO');
    if (process.env.FORMA_MESH_SCREENSHOT) await page.screenshot({ path: process.env.FORMA_MESH_SCREENSHOT });
    await page.getByRole('tab', { name: 'Object', exact: true }).click();

    // Save, then overwrite the same file via the native bridge (atomic rename).
    phase = 'save and overwrite';
    await choose(desktop, 'savePath', sceneA);
    await page.locator('#save-project').click();
    let project = await readProject(sceneA, (value) => value.objects.length === 5);
    let cube = project.objects.find((object) => object.name === 'Cube 01');
    assert.equal(project.version, 2);
    assert.equal(cube.type, 'mesh'); assert.equal(cube.shading, 'smooth');
    assert.equal(cube.mesh.vertices.length, 16); assert.equal(cube.mesh.faces.length, 14);
    assert.equal(cube.mesh.vertices[6][0], 1);
    assert.equal(cube.mesh.vertices[6][1], 0.8);
    assert.ok(cube.mesh.vertices[5][1] > -0.7, 'proportional editing moves a neighboring vertex');
    assert.deepEqual(Object.keys(project.camera).sort(), ['position', 'target']);
    assert.deepEqual(cube.keyframes.map((key) => key.frame), [0, 24]);
    assert.deepEqual({ mode: cube.array.mode, count: cube.array.count }, { mode: 'radial', count: 4 });
    await commit(page.locator('#object-name'), 'Saved cube A');
    await page.locator('#save-project').click();
    project = await readProject(sceneA, (value) => value.objects.some((object) => object.name === 'Saved cube A'));
    assert.equal((await fs.readdir(temp)).filter((name) => name.endsWith('.tmp')).length, 0, 'temporary saves are cleaned up');
    let dialogs = await desktop.evaluate(() => globalThis.__formaTestDialogs);
    assert.equal(dialogs.saves.length, 1, 'ordinary Save reuses the current project path');

    // Save As switches the project path. A rejected or oversized Open must not
    // replace either the scene or the current save destination.
    phase = 'save as and invalid open';
    await choose(desktop, 'savePath', sceneB);
    await menuAction(page, '#save-as');
    await readProject(sceneB, (value) => value.objects.some((object) => object.name === 'Saved cube A'));
    await fs.writeFile(invalid, '{"format":"not-forma"}', 'utf8');
    await choose(desktop, 'openPath', invalid);
    await menuAction(page, '#open-project');
    await waitStatus(page, 'Could not open project');
    assert.equal(await page.locator('.object-row[role=listitem]').count(), 5);
    await fs.writeFile(large, Buffer.alloc(10 * 1024 * 1024 + 1, 32));
    await choose(desktop, 'openPath', large);
    await menuAction(page, '#open-project');
    await waitStatus(page, '10 MB or smaller');
    await commit(page.locator('#object-name'), 'Saved cube B');
    await page.locator('#save-project').click();
    await readProject(sceneB, (value) => value.objects.some((object) => object.name === 'Saved cube B'));
    assert.equal(await fs.readFile(invalid, 'utf8'), '{"format":"not-forma"}', 'invalid input is not overwritten');
    assert.ok((await readProject(sceneA)).objects.some((object) => object.name === 'Saved cube A'));

    // Open accepts the validated file as the new save destination.
    phase = 'open and export';
    await choose(desktop, 'openPath', sceneA);
    await menuAction(page, '#open-project');
    await waitStatus(page, 'Project opened');
    await page.getByRole('button', { name: 'Select Saved cube A' }).click();
    await commit(page.getByRole('spinbutton', { name: 'Current frame' }), 12);
    assert.equal(await page.getByRole('spinbutton', { name: 'Position X' }).inputValue(), '3');
    await page.getByRole('tab', { name: 'Model', exact: true }).click();
    await page.getByRole('button', { name: 'Edit mesh', exact: true }).click();
    assert.equal(await page.locator('#mesh-count').textContent(), '16 vertices · 14 faces');
    assert.equal(await page.getByRole('checkbox', { name: 'Smooth mesh shading' }).isChecked(), true);
    await page.getByRole('button', { name: 'Vertex', exact: true }).click();
    await commit(page.getByRole('spinbutton', { name: 'Vertex number' }), 7);
    assert.equal(await page.getByRole('spinbutton', { name: 'Vertex X' }).inputValue(), '1');
    assert.equal(await page.getByRole('spinbutton', { name: 'Vertex Y' }).inputValue(), '0.8');
    assert.equal(await page.locator('#projection-toggle').textContent(), 'PERSP', 'projection is session-only on reopen');

    await choose(desktop, 'savePath', glb);
    await exportAction(page, '[data-export=glb]');
    await waitStatus(page, 'Exported the current frame');
    const glbBytes = await fs.readFile(glb);
    assert.equal(glbBytes.toString('ascii', 0, 4), 'glTF');
    assert.equal(glbBytes.readUInt32LE(4), 2);
    assert.equal(glbBytes.readUInt32LE(8), glbBytes.length);
    const jsonLength = glbBytes.readUInt32LE(12);
    const gltf = JSON.parse(glbBytes.subarray(20, 20 + jsonLength).toString('utf8').trim());
    assert.ok(gltf.nodes.filter((node) => Number.isInteger(node.mesh)).length >= 8, 'array copies must be baked into GLB');
    const cubeNode = gltf.nodes.find((node) => node.name === 'Saved cube A');
    assert.equal(cubeNode.translation[0], 3, 'GLB must reflect the interpolated current frame');
    const cubeMeshNode = cubeNode.children.map((index) => gltf.nodes[index]).find((node) => Number.isInteger(node.mesh));
    const position = gltf.meshes[cubeMeshNode.mesh].primitives[0].attributes.POSITION;
    assert.equal(gltf.accessors[position].count, 16, 'GLB contains the edited smooth mesh');
    assert.equal(gltf.animations, undefined, 'GLB is a current-frame snapshot, not animation');
    await choose(desktop, 'savePath', png);
    await exportAction(page, '[data-export=png]');
    await waitStatus(page, 'Saved the realtime viewport');
    const pngBytes = await fs.readFile(png);
    assert.equal(pngBytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.ok(pngBytes.readUInt32BE(16) > 200 && pngBytes.readUInt32BE(20) > 100);

    phase = 'version-1 migration and safe first save';
    const { createStarterProject } = await import('../app/model.js');
    const legacy = createStarterProject(); legacy.version = 1; legacy.name = 'Old project';
    const legacyContents = JSON.stringify(legacy, null, 2);
    await fs.writeFile(legacyFile, legacyContents, 'utf8');
    await choose(desktop, 'openPath', legacyFile);
    await menuAction(page, '#open-project');
    await waitStatus(page, 'first save');
    const saveCount = (await desktop.evaluate(() => globalThis.__formaTestDialogs.saves.length));
    await page.locator('#save-project').click(); // Cancel the first Save As.
    await eventually(async () => (await desktop.evaluate(() => globalThis.__formaTestDialogs.saves.length)) === saveCount + 1, 'canceled migration save dialog');
    await page.waitForFunction(() => !document.querySelector('#save-project').disabled);
    await choose(desktop, 'savePath', migratedFile);
    await page.locator('#save-project').click();
    const migrated = await readProject(migratedFile);
    assert.equal(migrated.version, 2); assert.equal(migrated.name, 'Old project');
    assert.equal(await fs.readFile(legacyFile, 'utf8'), legacyContents, 'opening and saving must not overwrite the legacy file by default');
    dialogs = await desktop.evaluate(() => globalThis.__formaTestDialogs);
    assert.ok(dialogs.saves.slice(-2).every((entry) => entry.defaultPath.endsWith('-v2.forma')));
    assert.deepEqual(errors, []);
    await desktop.close(); desktop = null;

    // Reopen a real saved scene after quitting the packaged app.
    phase = 'restart and reopen';
    result = await launch(exe, env);
    ({ desktop, page, errors } = result);
    await choose(desktop, 'openPath', sceneA);
    await menuAction(page, '#open-project');
    await waitStatus(page, 'Project opened');
    await page.getByRole('button', { name: 'Select Saved cube A' }).click();
    await commit(page.getByRole('spinbutton', { name: 'Current frame' }), 12);
    assert.equal(await page.getByRole('spinbutton', { name: 'Position X' }).inputValue(), '3');
    await page.getByRole('tab', { name: 'Model', exact: true }).click();
    await page.getByRole('button', { name: 'Edit mesh', exact: true }).click();
    assert.equal(await page.locator('#mesh-count').textContent(), '16 vertices · 14 faces');

    // Exercise the embedded worker from Electron's packaged file:// origin,
    // then save, reopen, and verify both halves as ordinary editable meshes.
    phase = 'offline solid tools and reopen';
    await page.locator('#exit-mesh-mode').click();
    await page.getByRole('button', { name: 'Sphere', exact: true }).click();
    await page.getByRole('tab', { name: 'Model', exact: true }).click();
    await page.locator('#split-solid').locator('xpath=ancestor::details').locator('summary').click();
    await page.locator('#split-solid').click();
    await waitStatus(page, 'Solid split into two objects');
    assert.equal(await page.locator('.object-row[role=listitem]').count(), 7);
    await page.locator('#undo').click();
    assert.equal(await page.locator('.object-row[role=listitem]').count(), 6);
    await page.locator('#redo').click();
    assert.equal(await page.locator('.object-row[role=listitem]').count(), 7);
    await choose(desktop, 'savePath', solidFile);
    await menuAction(page, '#save-as');
    const solids = await readProject(solidFile, (value) => value.objects.length === 7);
    const sphere = solids.objects.find((item) => item.name === 'Sphere 02');
    const half = solids.objects.find((item) => item.name === 'Sphere 02 split');
    assert.equal(sphere.type, 'mesh'); assert.equal(half.type, 'mesh');
    assert.ok(sphere.mesh.faces.length > 0 && half.mesh.faces.length > 0);
    await page.waitForFunction(() => !document.querySelector('#save-project').disabled);
    await choose(desktop, 'openPath', solidFile);
    await menuAction(page, '#open-project');
    await waitStatus(page, 'Project opened');
    await page.getByRole('button', { name: 'Select Sphere 02 split', exact: true }).click();
    await page.getByRole('tab', { name: 'Model', exact: true }).click();
    await page.getByRole('button', { name: 'Edit mesh', exact: true }).click();
    assert.match(await page.locator('#mesh-count').textContent(), /vertices · .* faces/);
    assert.deepEqual(errors, []);

    // Closing a dirty window invokes the host's warning. Cancel preserves the
    // scene; discard closes the real BrowserWindow.
    phase = 'unsaved-close protection';
    await page.getByRole('button', { name: 'Sphere', exact: true }).click();
    await page.evaluate(() => window.close());
    await eventually(async () => (await desktop.evaluate(() => globalThis.__formaTestDialogs.warnings.length)) > 0, 'unsaved-close warning');
    assert.equal(page.isClosed(), false, 'Cancel must keep the dirty window open');
    assert.equal(await page.locator('.object-row[role=listitem]').count(), 8);
    await choose(desktop, 'confirm', 1);
    const closed = page.waitForEvent('close', { timeout: 30000 });
    await page.evaluate(() => window.close()).catch(() => {});
    await closed;
    assert.deepEqual(errors, []);
    await desktop.close().catch(() => {});
    desktop = null;
    console.log('Packaged Windows app: sandbox, offline solid split and undo, proportional mesh editing, orthographic views, arrays, animation, project migration and save/open, size limits, GLB/PNG, restart and unsaved-close protection passed.');
  } finally {
    if (desktop) {
      await choose(desktop, 'confirm', 1).catch(() => {});
      await desktop.close().catch(() => {});
    }
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  }
})().catch((error) => {
  console.error(`Desktop test failed during ${phase}:`, error);
  if (process.env.GITHUB_ACTIONS === 'true') {
    const message = `${phase}: ${error.stack || error}`.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
    console.log(`::error title=Forma Studio desktop test::${message}`);
  }
  process.exitCode = 1;
});
