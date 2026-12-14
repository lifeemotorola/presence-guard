/* Forma Studio editor. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
import { createStarterProject, createObject, validateProject, evaluatedTransform, putKeyframe, clone, History, TYPE_LABELS, MAX_OBJECTS } from './model.js';
import { extrudeFace, insetFace, bevelFace, splitFace, flipFace, deleteFace, triangulateMesh, mirrorMesh, subdivideMesh, moveVertex, moveVertexTo, moveVertexProportionally, MIN_PROPORTIONAL_RADIUS, MAX_PROPORTIONAL_RADIUS } from './mesh.js';
import { Viewport, primitiveToMesh } from './viewport.js';
import solidWorkerSource from 'forma-solid-worker';

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const format = (value) => Number(value.toFixed(2)).toString();
const icon = (name) => `<svg aria-hidden="true"><use href="#i-${name}"></use></svg>`;
const glyph = (type) => ({ 'rounded-box': 'cube', cube: 'cube', sphere: 'sphere', cylinder: 'cylinder', cone: 'cone', torus: 'torus', plane: 'plane', icosahedron: 'sphere', mesh: 'cube' }[type]);
const state = {
  project: createStarterProject(), selectedId: 'starter-form', frame: 0,
  tab: 'object', tool: 'translate', playing: false, playStart: 0, playFrame: 0,
  meshEdit: null, legacySource: false, documentId: 0, solidBusy: false, solidCancel: null,
  proportional: { enabled: false, radius: 1.5, falloff: 'smooth' },
  history: new History(), saved: '', nextId: 0, dragBefore: null, vertexDrag: null, viewport: null,
};
state.saved = JSON.stringify(state.project);
let statusTimer;
let saveInProgress = false;
let allowUpdateClose = false;
let updateView = { supported: false, currentVersion: '0.5.0', phase: 'unsupported', autoCheck: false };

function say(message) {
  $('#status-text').textContent = message;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { $('#status-text').textContent = 'Ready to create'; }, 7000);
}
function selected() { return state.project.objects.find((object) => object.id === state.selectedId) || null; }
function snapshot() { return { project: clone(state.project), selectedId: state.selectedId, frame: state.frame }; }
function isDirty() { return JSON.stringify(state.project) !== state.saved; }
function refreshDirty() {
  $('#dirty-indicator').hidden = !isDirty();
  $('#project-title').textContent = state.project.name;
  document.title = `${isDirty() ? '● ' : ''}${state.project.name} — Forma Studio`;
  $('#undo').disabled = state.history.past.length === 0;
  $('#redo').disabled = state.history.future.length === 0;
  $('#save-project').disabled = saveInProgress;
  $('#save-as').disabled = saveInProgress;
}
function stopPlayback() {
  if (!state.playing) return;
  state.playing = false;
  $('#play').innerHTML = icon('play');
  $('#play').setAttribute('aria-label', 'Play animation');
  $('#play').title = 'Play animation';
}
function restore(value) {
  // Navigation is not an undoable scene edit. Keep the live camera and its
  // session-only orthographic zoom when restoring geometry or properties.
  const camera = state.viewport?.getCamera();
  state.project = validateProject(value.project);
  if (camera) state.project.camera = camera;
  state.selectedId = state.project.objects.some((object) => object.id === value.selectedId) ? value.selectedId : null;
  state.frame = clamp(value.frame, 0, state.project.timeline.end);
  stopPlayback();
  redraw();
}
function change(action) {
  stopPlayback();
  const before = snapshot();
  try {
    action();
    state.project = validateProject(state.project);
    if (JSON.stringify(before.project) !== JSON.stringify(state.project)) state.history.push(before);
    redraw();
    return true;
  } catch (error) {
    state.project = before.project;
    state.selectedId = before.selectedId;
    state.frame = before.frame;
    redraw();
    say(error.message || 'Could not make that change.');
    return false;
  }
}
function undo() {
  const previous = state.history.undo(snapshot());
  if (previous) { restore(previous); say('Undid the last change.'); }
}
function redo() {
  const next = state.history.redo(snapshot());
  if (next) { restore(next); say('Redid the last change.'); }
}
function selectObject(id) {
  stopPlayback();
  state.selectedId = state.project.objects.some((object) => object.id === id) ? id : null;
  if (state.meshEdit && state.meshEdit.id !== state.selectedId) state.meshEdit = null;
  state.viewport?.setMeshEdit(state.meshEdit, false);
  state.viewport?.select(state.selectedId);
  renderObjectList();
  renderInspector();
  renderTimeline();
}
function addShape(type) {
  if (state.project.objects.length >= MAX_OBJECTS) { say(`A scene can contain up to ${MAX_OBJECTS} objects.`); return; }
  const count = state.project.objects.filter((object) => object.type === type).length + 1;
  const id = `object-${Date.now().toString(36)}-${(++state.nextId).toString(36)}`;
  if (change(() => {
    const object = createObject(type, id, `${TYPE_LABELS[type]} ${String(count).padStart(2, '0')}`);
    state.project.objects.push(object);
    state.selectedId = id;
  })) say(`${TYPE_LABELS[type]} added. Use the move tool or inspector to position it.`);
}
function duplicateObject() {
  const source = selected();
  if (!source) return;
  if (state.project.objects.length >= MAX_OBJECTS) { say(`A scene can contain up to ${MAX_OBJECTS} objects.`); return; }
  const id = `object-${Date.now().toString(36)}-${(++state.nextId).toString(36)}`;
  if (change(() => {
    const copy = clone(source);
    copy.id = id;
    copy.name = `${source.name.slice(0, 73)} copy`;
    copy.transform.position[0] = clamp(copy.transform.position[0] + 1, -1000, 1000);
    for (const key of copy.keyframes) key.transform.position[0] = clamp(key.transform.position[0] + 1, -1000, 1000);
    state.project.objects.push(copy);
    state.selectedId = id;
  })) say('Duplicated the selected object.');
}
function deleteObject() {
  const object = selected();
  if (!object) return;
  if (change(() => {
    state.project.objects = state.project.objects.filter((item) => item.id !== object.id);
    state.selectedId = null;
  })) say('Object deleted. Use Undo to bring it back.');
}
function updateTransform(object, value) {
  if (object.keyframes.length) putKeyframe(object, state.frame, value);
  else object.transform = clone(value);
}
function reconcileMeshEdit() {
  if (!state.meshEdit) return;
  const object = selected();
  if (!object || object.id !== state.meshEdit.id || object.type !== 'mesh' || !object.visible) { state.meshEdit = null; return; }
  const size = state.meshEdit.component === 'face' ? object.mesh.faces.length : object.mesh.vertices.length;
  if (!Number.isInteger(state.meshEdit.index) || state.meshEdit.index < 0 || state.meshEdit.index >= size) state.meshEdit.index = null;
}
function redraw() {
  reconcileMeshEdit();
  state.viewport?.setMeshEdit(state.meshEdit, false);
  state.viewport?.rebuild(state.project);
  state.viewport?.setFrame(state.frame);
  state.viewport?.select(state.selectedId);
  renderObjectList();
  renderInspector();
  renderTimeline();
  refreshDirty();
}
function renderObjectList() {
  const list = $('#object-list');
  list.replaceChildren();
  $('#object-count').textContent = String(state.project.objects.length);
  $('#scene-stats').textContent = `${state.project.objects.length} ${state.project.objects.length === 1 ? 'object' : 'objects'}`;
  if (!state.project.objects.length) {
    const empty = document.createElement('div');
    empty.className = 'object-row empty';
    empty.textContent = 'Your scene is empty. Add a shape below to get started.';
    list.append(empty);
    return;
  }
  for (const object of [...state.project.objects].reverse()) {
    const row = document.createElement('div');
    row.className = `object-row${object.id === state.selectedId ? ' selected' : ''}`;
    row.setAttribute('role', 'listitem');
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'object-select'; button.dataset.select = object.id;
    button.setAttribute('aria-label', `Select ${object.name}`);
    button.setAttribute('aria-pressed', String(object.id === state.selectedId));
    const glyphSpan = document.createElement('span'); glyphSpan.className = 'object-glyph'; glyphSpan.innerHTML = icon(glyph(object.type));
    const label = document.createElement('span'); label.className = 'object-label'; label.textContent = object.name;
    button.append(glyphSpan, label);
    const visibility = document.createElement('button');
    visibility.type = 'button'; visibility.className = 'icon-button visibility-button'; visibility.dataset.visibility = object.id;
    visibility.setAttribute('aria-label', `${object.visible ? 'Hide' : 'Show'} ${object.name}`);
    visibility.title = object.visible ? 'Hide object' : 'Show object';
    visibility.innerHTML = icon(object.visible ? 'eye' : 'eye-off');
    row.append(button, visibility); list.append(row);
  }
}
function buildTransformFields() {
  const host = $('#transform-fields');
  host.replaceChildren();
  for (const [property, label, suffix] of [['position', 'Position', 'UNITS'], ['rotation', 'Rotation', 'DEGREES'], ['scale', 'Scale', '×']]) {
    const row = document.createElement('div'); row.className = 'transform-row';
    const title = document.createElement('div'); title.className = 'transform-row-head';
    const name = document.createElement('span'); name.textContent = label;
    const unit = document.createElement('span'); unit.textContent = suffix;
    title.append(name, unit);
    const fields = document.createElement('div'); fields.className = 'axis-fields';
    for (const [index, axis] of ['X', 'Y', 'Z'].entries()) {
      const field = document.createElement('label'); field.className = 'axis-field';
      const letter = document.createElement('span'); letter.textContent = axis;
      const input = document.createElement('input'); input.type = 'number'; input.step = property === 'rotation' ? '1' : '0.1';
      input.dataset.property = property; input.dataset.axis = String(index); input.setAttribute('aria-label', `${label} ${axis}`);
      if (property === 'scale') { input.min = '0.01'; input.max = '100'; }
      else if (property === 'rotation') { input.min = '-36000'; input.max = '36000'; }
      else { input.min = '-1000'; input.max = '1000'; }
      field.append(letter, input); fields.append(field);
    }
    row.append(title, fields); host.append(row);
  }
}
function updateTransformInputs() {
  const object = selected();
  if (!object) return;
  const current = evaluatedTransform(object, state.frame);
  for (const input of $$('#transform-fields input')) input.value = format(current[input.dataset.property][Number(input.dataset.axis)]);
}
function renderInspector() {
  for (const tab of $$('.inspector-tabs [role=tab]')) tab.setAttribute('aria-selected', String(tab.dataset.tab === state.tab));
  const object = selected();
  $('#no-selection').hidden = Boolean(object) || state.tab === 'scene';
  $('#pane-object').hidden = state.tab !== 'object' || !object;
  $('#pane-model').hidden = state.tab !== 'model' || !object;
  $('#pane-material').hidden = state.tab !== 'material' || !object;
  $('#pane-scene').hidden = state.tab !== 'scene';
  $('#mesh-mode-indicator').hidden = !state.meshEdit;
  if (state.meshEdit) $('#mesh-mode-kind').textContent = `${state.meshEdit.component.toUpperCase()} SELECT`;
  for (const button of $$('[data-tool]')) button.disabled = Boolean(state.meshEdit);
  $('#project-name-input').value = state.project.name;
  $('#background-color').value = state.project.world.background;
  $('#background-value').textContent = state.project.world.background.toUpperCase();
  for (const [id, key] of [['ambient', 'ambient'], ['key-light', 'key'], ['exposure', 'exposure']]) {
    $(`#${id}`).value = state.project.world[key]; $(`#${id}-value`).textContent = state.project.world[key].toFixed(2);
  }
  if (!object) return;
  $('#selected-name').textContent = object.name;
  $('#object-name').value = object.name;
  updateTransformInputs();
  $('#array-enabled').checked = object.array.enabled;
  $('#array-controls').hidden = !object.array.enabled;
  $('#array-mode').value = object.array.mode;
  $('#array-count').value = object.array.count;
  $('#array-distance').value = object.array.mode === 'radial' ? object.array.radius : object.array.spacing;
  $('#array-distance-label').firstChild.textContent = object.array.mode === 'radial' ? 'Radius' : 'Spacing';
  $('#material-color').value = object.material.color;
  $('#color-value').textContent = object.material.color.toUpperCase();
  $('#roughness').value = object.material.roughness; $('#roughness-value').textContent = object.material.roughness.toFixed(2);
  $('#metalness').value = object.material.metalness; $('#metalness-value').textContent = object.material.metalness.toFixed(2);
  renderMeshInspector(object);
}
function renderMeshInspector(object) {
  const edit = state.meshEdit;
  $('#model-object-name').textContent = object.name;
  $('#mesh-start').hidden = Boolean(edit);
  $('#mesh-controls').hidden = !edit;
  $('#solid-tools').hidden = Boolean(edit);
  $('#solid-fieldset').disabled = state.solidBusy || !object.visible || !state.viewport;
  $('#cancel-solid').hidden = !state.solidBusy;
  const operandSelect = $('#boolean-operand'), previousOperand = operandSelect.value;
  operandSelect.replaceChildren(new Option('Choose an object', ''));
  for (const candidate of state.project.objects) {
    if (candidate.id !== object.id && candidate.visible) operandSelect.add(new Option(candidate.name, candidate.id));
  }
  if ([...operandSelect.options].some((option) => option.value === previousOperand)) operandSelect.value = previousOperand;
  $('#apply-boolean').disabled = state.solidBusy || !object.visible || !state.viewport || !operandSelect.value;
  $('#enter-mesh-mode').disabled = !object.visible || !state.viewport || state.solidBusy;
  $('#enter-mesh-mode').title = object.visible ? 'Edit the selected geometry' : 'Show this object before editing it';
  $('#mesh-start-note').textContent = object.type === 'mesh' ? 'Resume editing the saved mesh.' : 'Converts the shape to editable geometry; conversion can be undone. Curved shapes use triangular faces.';
  if (!edit || object.type !== 'mesh') return;
  const isFace = edit.component === 'face', index = edit.index;
  const count = isFace ? object.mesh.faces.length : object.mesh.vertices.length;
  $('#mesh-count').textContent = `${object.mesh.vertices.length} vertices · ${object.mesh.faces.length} faces`;
  $('#mesh-smooth').checked = object.shading === 'smooth';
  for (const button of $$('[data-component]')) button.setAttribute('aria-pressed', String(button.dataset.component === edit.component));
  $('#mesh-instruction').textContent = isFace ? 'Click a face in the viewport, or enter its number below.' : 'Click a vertex, then drag its local-axis gizmo or set its coordinates below.';
  $('#mesh-component-label').textContent = isFace ? 'Face number' : 'Vertex number';
  $('#mesh-component-number').max = count;
  $('#mesh-component-number').value = Number.isInteger(index) ? String(index + 1) : '';
  $('#face-controls').hidden = !isFace;
  $('#vertex-controls').hidden = isFace;
  $('#selected-face-label').textContent = isFace && Number.isInteger(index) ? `#${index + 1}` : 'NONE';
  $('#selected-vertex-label').textContent = !isFace && Number.isInteger(index) ? `#${index + 1}` : 'NONE';
  for (const id of ['extrude-face', 'inset-face', 'bevel-face', 'split-face', 'flip-face', 'delete-face']) {
    $(`#${id}`).disabled = !isFace || !Number.isInteger(index);
  }
  for (const input of $$('#vertex-fields input')) {
    const vertex = !isFace && Number.isInteger(index) ? object.mesh.vertices[index] : null;
    input.disabled = !vertex;
    input.value = vertex ? String(Number(vertex[Number(input.dataset.vertexAxis)].toFixed(6))) : '';
  }
  $('#proportional-enabled').checked = state.proportional.enabled;
  $('#proportional-controls').hidden = !state.proportional.enabled;
  $('#proportional-radius').value = String(state.proportional.radius);
  $('#proportional-falloff').value = state.proportional.falloff;
}
function renderTimeline() {
  const object = selected();
  const end = state.project.timeline.end;
  $('#fps-display').textContent = `${state.project.timeline.fps} FPS`;
  $('#end-frame').value = end;
  $('#end-readout').textContent = `/ ${end}`;
  $('#ruler-end').textContent = String(end);
  $('#frame-input').max = end; $('#frame-input').value = state.frame;
  $('#frame-range').max = end; $('#frame-range').value = state.frame;
  $('#track-name').textContent = object?.name || 'Select an object';
  $('#add-key').disabled = !object;
  $('#delete-key').disabled = !object || !object.keyframes.some((key) => key.frame === state.frame);
  const markers = $('#key-markers'); markers.replaceChildren();
  if (object) for (const key of object.keyframes) {
    const button = document.createElement('button');
    button.type = 'button'; button.className = `key-marker${key.frame === state.frame ? ' current' : ''}`;
    button.dataset.frame = String(key.frame); button.style.left = `${key.frame / end * 100}%`;
    button.title = `Go to keyframe ${key.frame}`; button.setAttribute('aria-label', `Go to keyframe ${key.frame}`);
    markers.append(button);
  }
}
function setFrame(value) {
  state.frame = clamp(Math.round(Number.isFinite(value) ? value : 0), 0, state.project.timeline.end);
  state.viewport?.setFrame(state.frame);
  renderTimeline();
  updateTransformInputs();
}
function addKey() {
  const object = selected(); if (!object) return;
  const value = evaluatedTransform(object, state.frame);
  if (change(() => putKeyframe(object, state.frame, value))) say(`Keyframe saved at frame ${state.frame}. Transform edits now auto-key this object.`);
}
function removeKey() {
  const object = selected(); if (!object) return;
  const value = evaluatedTransform(object, state.frame);
  if (!object.keyframes.some((key) => key.frame === state.frame)) return;
  change(() => {
    object.keyframes = object.keyframes.filter((key) => key.frame !== state.frame);
    if (!object.keyframes.length) object.transform = value;
  });
  say('Keyframe removed.');
}
function togglePlayback() {
  if (state.playing) { stopPlayback(); return; }
  state.playing = true; state.playStart = 0; state.playFrame = state.frame;
  $('#play').innerHTML = icon('pause'); $('#play').setAttribute('aria-label', 'Pause animation'); $('#play').title = 'Pause animation';
}
function onTick(time) {
  if (!state.playing) return;
  if (!state.playStart) state.playStart = time;
  const elapsed = Math.floor((time - state.playStart) * state.project.timeline.fps / 1000);
  const next = (state.playFrame + elapsed) % (state.project.timeline.end + 1);
  if (next !== state.frame) setFrame(next);
}
function setTool(tool) {
  state.tool = tool;
  for (const button of $$('[data-tool]')) { const active = button.dataset.tool === tool; button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active)); }
  state.viewport?.setTool(tool);
}
function setWorkspace(layout) {
  for (const button of $$('[data-layout]')) {
    const active = button.dataset.layout === layout;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  }
  $('.center-panel').classList.toggle('animate-mode', layout === 'animate');
  if (layout === 'model') state.tab = 'model';
  else if (layout === 'layout') state.tab = 'object';
  renderInspector();
}
function enterMeshMode() {
  const object = selected();
  if (!object || !object.visible || !state.viewport) { say('Select a visible object and make sure the 3D view is available.'); return; }
  stopPlayback();
  if (object.type !== 'mesh') {
    try {
      const mesh = primitiveToMesh(object.type);
      const shading = ['rounded-box', 'sphere', 'torus'].includes(object.type) ? 'smooth' : 'flat';
      if (!change(() => { object.type = 'mesh'; object.mesh = mesh; object.shading = shading; })) return;
    } catch (error) { say(`Could not convert this shape: ${error.message}`); return; }
  }
  state.meshEdit = { id: state.selectedId, component: 'face', index: null, copyIndex: 0 };
  setWorkspace('model');
  redraw();
  say('Edit mode: select a face or vertex. Changes affect every array copy.');
}
function exitMeshMode() {
  if (!state.meshEdit) return;
  state.meshEdit = null;
  redraw();
  say('Object mode. The edited mesh is kept in your project.');
}
function setMeshComponent(component) {
  if (!state.meshEdit || !['face', 'vertex'].includes(component)) return;
  state.meshEdit.component = component;
  state.meshEdit.index = null;
  state.meshEdit.copyIndex = 0;
  state.viewport?.setMeshEdit(state.meshEdit);
  renderInspector();
}
function setMeshSelection(index, copyIndex = 0) {
  if (!state.meshEdit) return;
  const object = selected();
  const size = state.meshEdit.component === 'face' ? object.mesh.faces.length : object.mesh.vertices.length;
  state.meshEdit.index = Number.isInteger(index) && index >= 0 && index < size ? index : null;
  state.meshEdit.copyIndex = Number.isInteger(copyIndex) && copyIndex >= 0 ? copyIndex : 0;
  state.viewport?.setMeshEdit(state.meshEdit);
  renderInspector();
}
function applyFaceOperation(operation) {
  const object = selected(), edit = state.meshEdit;
  if (!object || !edit || edit.component !== 'face' || !Number.isInteger(edit.index)) { say('Select a face first.'); return; }
  const actions = {
    extrude: () => extrudeFace(object.mesh, edit.index, $('#extrude-distance').valueAsNumber),
    inset: () => insetFace(object.mesh, edit.index, $('#inset-amount').valueAsNumber),
    bevel: () => bevelFace(object.mesh, edit.index, $('#face-bevel-fraction').valueAsNumber, $('#face-bevel-depth').valueAsNumber),
    split: () => splitFace(object.mesh, edit.index),
    flip: () => flipFace(object.mesh, edit.index),
    delete: () => deleteFace(object.mesh, edit.index),
  };
  if (!actions[operation]) return;
  if (change(() => { object.mesh = actions[operation](); })) {
    if (operation === 'delete') setMeshSelection(null);
    const messages = {
      extrude: 'Face extruded.', inset: 'Face inset.', bevel: 'Face perimeter beveled.',
      split: 'Face split along a diagonal.', flip: 'Face direction flipped; check neighboring normals.',
      delete: 'Face deleted; the mesh now has an opening.',
    };
    say(`${messages[operation]} Use Undo to go back.`);
  }
}
function applySubdivision() {
  const object = selected(); if (!object || !state.meshEdit) return;
  if (change(() => { object.mesh = subdivideMesh(object.mesh); })) {
    setMeshSelection(null);
    say('Mesh subdivided linearly. Use Undo to go back.');
  }
}
function applyWholeMeshOperation(operation) {
  const object = selected(); if (!object || !state.meshEdit) return;
  if (change(() => {
    object.mesh = operation === 'triangulate' ? triangulateMesh(object.mesh) : mirrorMesh(object.mesh, Number($('#mirror-axis').value));
  })) {
    if (operation === 'triangulate') setMeshSelection(null);
    say(operation === 'triangulate' ? 'Mesh triangulated. Use Undo to go back.' : 'Mesh mirrored around its local origin. Use Undo to go back.');
  }
}
function setProportional(settings) {
  state.proportional = { ...state.proportional, ...settings };
  state.viewport?.setProportional(state.proportional);
  renderInspector();
}

// A fresh worker for each operation makes cancellation and memory cleanup
// reliable. Its script and WASM are embedded in the local renderer bundle.
function runSolidWorker(job) {
  return new Promise((resolve, reject) => {
    let worker, url, timer, finished = false;
    const finish = (error, value) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      worker?.terminate();
      if (url) URL.revokeObjectURL(url);
      state.solidCancel = null;
      if (error) reject(error); else resolve(value);
    };
    try {
      url = URL.createObjectURL(new Blob([solidWorkerSource], { type: 'text/javascript' }));
      worker = new Worker(url);
      worker.onmessage = (event) => event.data?.ok ? finish(null, event.data.result) : finish(new Error(event.data?.error || 'The solid operation failed.'));
      worker.onerror = (event) => { event.preventDefault(); finish(new Error('The solid worker could not start. Try restarting Forma Studio.')); };
      worker.onmessageerror = () => finish(new Error('Could not read the solid operation result.'));
      timer = setTimeout(() => finish(new Error('Solid calculation timed out; try simpler meshes.')), 30000);
      state.solidCancel = () => finish(new Error('Solid calculation canceled.'));
      worker.postMessage(job);
    } catch (error) { finish(error); }
  });
}
function sceneWithoutCamera() {
  const { camera: _camera, ...scene } = state.project;
  return JSON.stringify(scene);
}
function multipleCopies(object) { return object.array.enabled && object.array.count > 1; }
function editableSource(object) { return object.type === 'mesh' ? object.mesh : primitiveToMesh(object.type); }
async function applySolidOperation(kind) {
  const target = selected();
  if (state.solidBusy || state.meshEdit) return;
  if (!target || !target.visible || !state.viewport) { say('Select a visible object with an available 3D view.'); return; }
  if (multipleCopies(target)) { say('Disable the selected object’s multi-copy array before using solid tools.'); return; }
  if (kind === 'split' && state.project.objects.length >= MAX_OBJECTS) { say(`A scene can contain up to ${MAX_OBJECTS} objects.`); return; }
  let operand = null, job;
  const hideOperand = $('#boolean-hide-operand').checked;
  try {
    job = { kind, targetMesh: editableSource(target) };
    if (kind === 'boolean') {
      operand = state.project.objects.find((item) => item.id === $('#boolean-operand').value && item.id !== target.id && item.visible);
      if (!operand) throw new Error('Choose another visible object for the Boolean.');
      if (multipleCopies(operand)) throw new Error('Disable the other object’s multi-copy array before using Boolean.');
      Object.assign(job, {
        operation: $('#boolean-operation').value, operandMesh: editableSource(operand),
        targetTransform: evaluatedTransform(target, state.frame), operandTransform: evaluatedTransform(operand, state.frame),
      });
    } else if (kind === 'split') Object.assign(job, { axis: $('#split-axis').value, offset: $('#split-offset').valueAsNumber });
    else if (kind === 'bevel') job.width = $('#edge-bevel-width').valueAsNumber;
    else if (kind !== 'hull') throw new Error('Unknown solid operation.');
  } catch (error) { say(error.message || 'Could not prepare that operation.'); return; }

  stopPlayback();
  const baseline = sceneWithoutCamera(), frame = state.frame, documentId = state.documentId, targetId = target.id, operandId = operand?.id;
  state.solidBusy = true;
  renderInspector();
  say('Calculating solid geometry locally…');
  try {
    const result = await runSolidWorker(job);
    // Never apply a stale result after undo, selection, frame or scene changes.
    if (documentId !== state.documentId || frame !== state.frame || state.playing || state.meshEdit || state.dragBefore || state.selectedId !== targetId || sceneWithoutCamera() !== baseline) {
      say('The scene changed during the calculation; the result was discarded.'); return;
    }
    let splitId;
    if (kind === 'split') {
      do { splitId = `object-${Date.now().toString(36)}-${(++state.nextId).toString(36)}`; }
      while (state.project.objects.some((item) => item.id === splitId));
    }
    if (change(() => {
      const current = selected();
      if (kind === 'split') {
        const other = clone(current);
        other.id = splitId; other.name = `${current.name.slice(0, 73)} split`;
        other.type = 'mesh'; other.mesh = result.negative; other.shading = 'flat';
        state.project.objects.push(other);
        current.type = 'mesh'; current.mesh = result.positive; current.shading = 'flat';
      } else {
        current.type = 'mesh'; current.mesh = result; current.shading = 'flat';
        if (kind === 'boolean' && hideOperand) state.project.objects.find((item) => item.id === operandId).visible = false;
      }
    })) {
      const messages = {
        boolean: 'Boolean applied. The selected object now contains the result.',
        bevel: 'Edges beveled. The result is an editable mesh.',
        split: 'Solid split into two objects. Select one in the list to move it.',
        hull: 'Convex hull created. Concave details and holes were removed.',
      };
      say(`${messages[kind]} Use Undo to go back.`);
    }
  } catch (error) { say(error.message || 'Could not complete the solid operation.'); }
  finally { state.solidBusy = false; renderInspector(); }
}
function safeName() {
  return state.project.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').trim().replace(/[. ]+$/g, '').slice(0, 70) || 'Untitled scene';
}
function download(bytes, filename, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const link = document.createElement('a'); link.href = url; link.download = filename; link.hidden = true;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
async function saveProject(saveAs = false) {
  if (saveInProgress) { say('A save is already in progress.'); return false; }
  saveInProgress = true;
  refreshDirty();
  try {
    if (state.viewport) state.project.camera = state.viewport.getCamera();
    const projectToSave = validateProject(state.project);
    const savedSnapshot = JSON.stringify(projectToSave);
    const text = JSON.stringify(projectToSave, null, 2);
    const documentId = state.documentId, legacy = state.legacySource;
    // A v2 save cannot be opened in 0.1. Ask for a new path by default so the
    // original v1 project remains available to the older app.
    const name = legacy ? `${safeName().slice(0, 65)}-v2` : safeName();
    if (window.forma) {
      const result = await window.forma.saveProject(text, name, saveAs || legacy);
      if (result.canceled) return false;
    } else download(text, `${name}.forma`, 'application/json');
    // Do not mark a different document or newer changes as saved if a native
    // dialog was open while the user continued working.
    if (documentId !== state.documentId) { say('Earlier project saved; the current scene is unchanged.'); return false; }
    state.legacySource = false;
    state.saved = savedSnapshot;
    refreshDirty();
    if (isDirty()) { say('Project saved, but newer changes are not saved yet.'); return false; }
    say('Project saved.'); return true;
  } catch (error) { say(`Could not save: ${error.message}`); return false; }
  finally { saveInProgress = false; refreshDirty(); }
}
function confirmUnsaved() {
  if (!isDirty()) return Promise.resolve(true);
  const dialog = $('#confirm-dialog');
  return new Promise((resolve) => {
    const finish = async (choice) => {
      dialog.removeEventListener('click', handler); dialog.removeEventListener('cancel', cancel);
      if (dialog.open) dialog.close();
      if (choice === 'save') resolve(await saveProject());
      else resolve(choice === 'discard');
    };
    const handler = (event) => { const button = event.target.closest('[data-confirm]'); if (button) finish(button.dataset.confirm); };
    const cancel = (event) => { event.preventDefault(); finish('cancel'); };
    dialog.addEventListener('click', handler); dialog.addEventListener('cancel', cancel); dialog.showModal();
    dialog.querySelector('[data-confirm=cancel]').focus();
  });
}
function renderUpdates(value) {
  if (!value || typeof value !== 'object') return;
  const previous = updateView.phase;
  updateView = value;
  if (value.phase === 'error') allowUpdateClose = false;
  $('#updates-version').textContent = `Installed version: ${value.currentVersion}`;
  const size = value.size ? ` (${Math.ceil(value.size / 1024 / 1024)} MiB)` : '';
  const messages = {
    unsupported: 'Online updates are available in the installable Windows edition. This portable or browser edition stays offline; install the new edition once to receive updates here.',
    idle: 'Check for a newer version whenever you are ready.',
    checking: 'Checking GitHub for updates…',
    current: 'No newer compatible version is available.',
    available: `Version ${value.version} is available${size}. Choose whether to download it.`,
    downloading: `Downloading version ${value.version}… ${value.percent ?? 0}%`,
    downloaded: `Version ${value.version} is ready. Save your work, then restart to install it.`,
    installing: 'Starting the installer and closing Forma Studio…',
    error: 'Could not check, download or start the update. Check your connection and try again. Your project has not been changed.',
  };
  $('#updates-status').textContent = messages[value.phase] || messages.error;
  $('#updates-auto').checked = Boolean(value.autoCheck);
  $('#updates-auto').disabled = !value.supported || value.phase === 'installing';
  $('#updates-check').disabled = !value.supported || ['checking', 'downloading', 'downloaded', 'installing'].includes(value.phase);
  $('#updates-download').hidden = value.phase !== 'available';
  $('#updates-install').hidden = value.phase !== 'downloaded';
  $('#updates-close').disabled = value.phase === 'installing';
  $('#updates-progress').hidden = value.phase !== 'downloading';
  $('#updates-progress').value = value.percent || 0;
  $('#update-badge').hidden = !['available', 'downloading', 'downloaded'].includes(value.phase);
  if (value.phase === 'available' && previous !== 'available' && !$('#updates-dialog').open) say(`Forma Studio ${value.version} is available. Open File → Software updates.`);
}
async function installUpdate() {
  if (!window.forma?.updates || updateView.phase !== 'downloaded') return;
  if (saveInProgress || state.solidBusy) { say('Finish the current save or solid calculation before installing an update.'); return; }
  if (!await confirmUnsaved()) return;
  // The update dialog is modal and the solid worker is idle, so no scene edit
  // can race the save/discard decision. Suppress only the close caused by this
  // explicit restart; a normal close still uses the desktop unsaved warning.
  allowUpdateClose = true;
  try {
    const result = await window.forma.updates.install();
    renderUpdates(result);
    if (result.phase !== 'installing') allowUpdateClose = false;
  } catch { allowUpdateClose = false; say('Could not start the update. Your scene is still open.'); }
}

async function newProject() {
  if (saveInProgress) { say('Wait for the current save to finish before creating a scene.'); return; }
  if (!await confirmUnsaved()) return;
  if (window.forma) await window.forma.forgetProject();
  const project = createStarterProject(); project.objects = [];
  state.project = project; state.selectedId = null; state.frame = 0; state.meshEdit = null; state.legacySource = false; state.documentId++; state.history.clear();
  state.saved = JSON.stringify(project); state.viewport?.setProjection('perspective', false); state.viewport?.setCamera(project.camera); redraw(); say('New scene ready. Add a shape to begin.');
}
function parseProject(text) {
  if (typeof text !== 'string' || text.length > 10 * 1024 * 1024) throw new Error('Project file is too large.');
  const value = JSON.parse(text);
  return { project: validateProject(value), legacy: value.version === 1 };
}
async function loadText(text, acceptNative = false) {
  try {
    const { project, legacy } = parseProject(text);
    if (acceptNative) await window.forma.acceptOpenedProject();
    state.project = project; state.selectedId = project.objects[0]?.id || null; state.frame = 0; state.meshEdit = null; state.legacySource = legacy; state.documentId++;
    state.history.clear(); state.saved = JSON.stringify(project);
    state.viewport?.setProjection('perspective', false); state.viewport?.setCamera(project.camera); redraw();
    say(legacy ? 'Project opened from 0.1. The first save will ask for a new version-2 file.' : 'Project opened.');
  } catch (error) { say(`Could not open project: ${error.message}`); }
}
async function openProject() {
  if (saveInProgress) { say('Wait for the current save to finish before opening a project.'); return; }
  if (!await confirmUnsaved()) return;
  if (window.forma) {
    try { const result = await window.forma.openProject(); if (!result.canceled) await loadText(result.text, true); }
    catch (error) { say(`Could not open project: ${error.message}`); }
  } else { $('#file-input').value = ''; $('#file-input').click(); }
}
async function exportFile(kind) {
  if (!state.viewport) { say('The 3D view must be available to export.'); return; }
  stopPlayback();
  try {
    say(kind === 'glb' ? 'Preparing your 3D model…' : 'Preparing your viewport image…');
    const data = kind === 'glb' ? await state.viewport.exportGlb() : await state.viewport.renderPng();
    if (!(data instanceof ArrayBuffer)) throw new Error('The exporter did not return a file.');
    if (window.forma) {
      const result = await window.forma.exportFile(kind, new Uint8Array(data), safeName());
      if (result.canceled) { say('Export canceled.'); return; }
    } else download(data, `${safeName()}.${kind}`, kind === 'glb' ? 'model/gltf-binary' : 'image/png');
    say(kind === 'glb' ? 'Exported the current frame as GLB. Animation is not included.' : 'Saved the realtime viewport as a PNG image.');
  } catch (error) { say(`Could not export: ${error.message}`); }
}

buildTransformFields();
try {
  state.viewport = new Viewport($('#viewport-canvas'), state.project, {
    onSelect: selectObject,
    onMeshSelect: setMeshSelection,
    onTick,
    onCamera: (camera) => { state.project.camera = camera; refreshDirty(); },
    onView: (view) => { $('#view-select').value = view; },
    onProjection: (projection) => {
      const button = $('#projection-toggle'), orthographic = projection === 'orthographic';
      button.textContent = orthographic ? 'ORTHO' : 'PERSP';
      button.setAttribute('aria-pressed', String(orthographic));
      button.classList.toggle('active', orthographic);
      button.title = orthographic ? 'Orthographic projection — switch to perspective' : 'Perspective projection — switch to orthographic';
    },
    onDragStart: () => {
      stopPlayback();
      state.dragBefore = snapshot();
      const edit = state.meshEdit;
      const object = state.dragBefore.project.objects.find((item) => item.id === edit?.id);
      state.vertexDrag = edit?.component === 'vertex' && state.proportional.enabled && object?.type === 'mesh'
        ? { id: edit.id, index: edit.index, mesh: object.mesh, settings: { ...state.proportional } } : null;
    },
    onVertexDrag: (position) => {
      const object = selected(), edit = state.meshEdit;
      if (!object || !edit || edit.component !== 'vertex' || !Number.isInteger(edit.index)) return null;
      try {
        const drag = state.vertexDrag;
        object.mesh = drag && drag.id === edit.id && drag.index === edit.index
          ? moveVertexProportionally(drag.mesh, edit.index, position, drag.settings.radius, drag.settings.falloff)
          : moveVertexTo(object.mesh, edit.index, position);
        renderMeshInspector(object); refreshDirty();
        return object.mesh;
      } catch (error) { say(error.message); return null; }
    },
    onDrag: (value) => {
      const object = selected(); if (!object) return;
      try { updateTransform(object, value); updateTransformInputs(); renderTimeline(); refreshDirty(); }
      catch (error) { say(error.message); }
    },
    onDragEnd: () => {
      if (state.dragBefore && JSON.stringify(state.dragBefore.project) !== JSON.stringify(state.project)) state.history.push(state.dragBefore);
      state.dragBefore = null; state.vertexDrag = null; refreshDirty();
      // Reconcile the gizmo with the model after mouseUp; an edit may have
      // been refused (for example, at the keyframe limit).
      requestAnimationFrame(() => { if (!state.dragBefore) redraw(); });
    },
    onError: say,
  });
  state.viewport.select(state.selectedId);
} catch (error) {
  $('#webgl-error').hidden = false;
  say('The 3D view could not start. A supported WebGL graphics driver is required.');
  console.error('WebGL initialization failed:', error);
}
redraw();

$('#object-list').addEventListener('click', (event) => {
  const select = event.target.closest('[data-select]');
  const toggle = event.target.closest('[data-visibility]');
  if (select) selectObject(select.dataset.select);
  if (toggle) change(() => { const object = state.project.objects.find((item) => item.id === toggle.dataset.visibility); object.visible = !object.visible; });
});
for (const button of $$('[data-add]')) button.addEventListener('click', () => addShape(button.dataset.add));
for (const button of $$('[data-tool]')) button.addEventListener('click', () => setTool(button.dataset.tool));
for (const button of $$('.inspector-tabs [role=tab]')) button.addEventListener('click', () => {
  state.tab = button.dataset.tab;
  if (state.tab === 'model') setWorkspace('model'); else renderInspector();
});
for (const button of $$('[data-layout]')) button.addEventListener('click', () => setWorkspace(button.dataset.layout));
$('#undo').addEventListener('click', undo); $('#redo').addEventListener('click', redo);
$('#duplicate-object').addEventListener('click', duplicateObject); $('#delete-object').addEventListener('click', deleteObject);
$('#enter-mesh-mode').addEventListener('click', enterMeshMode);
$('#exit-mesh-mode').addEventListener('click', exitMeshMode);
for (const button of $$('[data-component]')) button.addEventListener('click', () => setMeshComponent(button.dataset.component));
$('#mesh-component-number').addEventListener('change', (event) => {
  const value = event.target.valueAsNumber;
  setMeshSelection(Number.isInteger(value) ? value - 1 : null);
});
for (const [id, operation] of [['extrude-face', 'extrude'], ['inset-face', 'inset'], ['bevel-face', 'bevel'], ['split-face', 'split'], ['flip-face', 'flip'], ['delete-face', 'delete']]) {
  $(`#${id}`).addEventListener('click', () => applyFaceOperation(operation));
}
$('#subdivide-mesh').addEventListener('click', applySubdivision);
$('#triangulate-mesh').addEventListener('click', () => applyWholeMeshOperation('triangulate'));
$('#mirror-mesh').addEventListener('click', () => applyWholeMeshOperation('mirror'));
$('#boolean-operand').addEventListener('change', () => { const object = selected(); if (object) renderMeshInspector(object); });
for (const [id, operation] of [['apply-boolean', 'boolean'], ['bevel-edges', 'bevel'], ['split-solid', 'split'], ['convex-hull', 'hull']]) {
  $(`#${id}`).addEventListener('click', () => applySolidOperation(operation));
}
$('#cancel-solid').addEventListener('click', () => state.solidCancel?.());
$('#mesh-smooth').addEventListener('change', (event) => change(() => { selected().shading = event.target.checked ? 'smooth' : 'flat'; }));
$('#proportional-enabled').addEventListener('change', (event) => {
  setProportional({ enabled: event.target.checked });
  say(state.proportional.enabled ? 'Proportional vertex editing on.' : 'Proportional vertex editing off.');
});
$('#proportional-radius').addEventListener('change', (event) => {
  const radius = event.target.valueAsNumber;
  if (!Number.isFinite(radius) || radius < MIN_PROPORTIONAL_RADIUS || radius > MAX_PROPORTIONAL_RADIUS) {
    renderInspector(); say(`Influence radius must be between ${MIN_PROPORTIONAL_RADIUS} and ${MAX_PROPORTIONAL_RADIUS} local units.`); return;
  }
  setProportional({ radius });
});
$('#proportional-falloff').addEventListener('change', (event) => {
  if (['smooth', 'linear', 'sharp'].includes(event.target.value)) setProportional({ falloff: event.target.value });
});
$('#vertex-fields').addEventListener('change', (event) => {
  const input = event.target.closest('input[data-vertex-axis]'), object = selected(), edit = state.meshEdit;
  if (!input || !object || !edit || edit.component !== 'vertex' || !Number.isInteger(edit.index)) return;
  const value = input.valueAsNumber;
  if (!Number.isFinite(value)) { renderInspector(); return; }
  if (change(() => {
    const axis = Number(input.dataset.vertexAxis);
    if (!state.proportional.enabled) object.mesh = moveVertex(object.mesh, edit.index, axis, value);
    else {
      const position = [...object.mesh.vertices[edit.index]];
      position[axis] = value;
      object.mesh = moveVertexProportionally(object.mesh, edit.index, position, state.proportional.radius, state.proportional.falloff);
    }
  })) say(state.proportional.enabled ? 'Vertex and nearby points moved in local space.' : 'Vertex moved in local space.');
});
$('#object-name').addEventListener('change', (event) => { const value = event.target.value.trim().slice(0, 80); if (!value) { renderInspector(); say('An object needs a name.'); return; } change(() => { selected().name = value; }); });
$('#transform-fields').addEventListener('change', (event) => {
  const input = event.target.closest('input[data-property]'); const object = selected(); if (!input || !object) return;
  const property = input.dataset.property, axis = Number(input.dataset.axis);
  const raw = input.valueAsNumber;
  if (!Number.isFinite(raw)) { updateTransformInputs(); return; }
  const value = evaluatedTransform(object, state.frame);
  value[property][axis] = property === 'scale' ? clamp(raw, 0.01, 100) : property === 'rotation' ? clamp(raw, -36000, 36000) : clamp(raw, -1000, 1000);
  if (change(() => updateTransform(object, value)) && object.keyframes.length) say(`Auto-keyed transform at frame ${state.frame}.`);
});
$('#array-enabled').addEventListener('change', (event) => change(() => { selected().array.enabled = event.target.checked; }));
$('#array-mode').addEventListener('change', (event) => change(() => { selected().array.mode = event.target.value; }));
$('#array-count').addEventListener('change', (event) => { const value = event.target.valueAsNumber; if (!Number.isFinite(value)) { renderInspector(); return; } change(() => { selected().array.count = clamp(Math.round(value), 1, 20); }); });
$('#array-distance').addEventListener('change', (event) => { const value = event.target.valueAsNumber; if (!Number.isFinite(value)) { renderInspector(); return; } change(() => { const array = selected().array; array[array.mode === 'radial' ? 'radius' : 'spacing'] = clamp(value, 0.1, 20); }); });
$('#material-color').addEventListener('change', (event) => change(() => { selected().material.color = event.target.value; }));
for (const key of ['roughness', 'metalness']) {
  $(`#${key}`).addEventListener('input', (event) => { $(`#${key}-value`).textContent = Number(event.target.value).toFixed(2); });
  $(`#${key}`).addEventListener('change', (event) => change(() => { selected().material[key] = clamp(Number(event.target.value), 0, 1); }));
}
$('#project-name-input').addEventListener('change', (event) => { const value = event.target.value.trim().slice(0, 100); if (!value) { renderInspector(); say('A project needs a name.'); return; } change(() => { state.project.name = value; }); });
$('#background-color').addEventListener('change', (event) => change(() => { state.project.world.background = event.target.value; }));
for (const [id, key, min, max] of [['ambient', 'ambient', 0, 3], ['key-light', 'key', 0, 6], ['exposure', 'exposure', 0.1, 3]]) {
  $(`#${id}`).addEventListener('input', (event) => { $(`#${id}-value`).textContent = Number(event.target.value).toFixed(2); });
  $(`#${id}`).addEventListener('change', (event) => change(() => { state.project.world[key] = clamp(Number(event.target.value), min, max); }));
}
$('#focus-object').addEventListener('click', () => { if (!state.viewport?.frameSelected()) say('Select a visible object to frame it.'); });
$('#view-select').addEventListener('change', (event) => state.viewport?.setView(event.target.value));
function toggleProjection() {
  const orthographic = $('#projection-toggle').getAttribute('aria-pressed') === 'true';
  state.viewport?.setProjection(orthographic ? 'perspective' : 'orthographic');
}
$('#projection-toggle').addEventListener('click', toggleProjection);
$('#toggle-grid').addEventListener('click', (event) => { const button = event.currentTarget; const value = button.getAttribute('aria-pressed') !== 'true'; button.setAttribute('aria-pressed', String(value)); button.classList.toggle('active', value); state.viewport?.setGrid(value); });
$('#toggle-snap').addEventListener('click', (event) => { const button = event.currentTarget; const value = button.getAttribute('aria-pressed') !== 'true'; button.setAttribute('aria-pressed', String(value)); button.classList.toggle('active', value); state.viewport?.setSnap(value); say(value ? 'Transform snapping on: 0.5 units, 15 degrees, 0.1 scale.' : 'Transform snapping off.'); });
$('#wireframe').addEventListener('click', (event) => { const button = event.currentTarget; const value = button.getAttribute('aria-pressed') !== 'true'; button.setAttribute('aria-pressed', String(value)); button.classList.toggle('active', value); state.viewport?.setWireframe(value); });
$('#frame-range').addEventListener('input', (event) => { stopPlayback(); setFrame(Number(event.target.value)); });
$('#frame-input').addEventListener('change', (event) => { stopPlayback(); setFrame(event.target.valueAsNumber); });
$('#end-frame').addEventListener('change', (event) => {
  const raw = event.target.valueAsNumber; if (!Number.isFinite(raw)) { renderTimeline(); return; }
  const value = clamp(Math.round(raw), 1, 600);
  const latest = Math.max(0, ...state.project.objects.flatMap((object) => object.keyframes.map((key) => key.frame)));
  if (value < latest) { renderTimeline(); say(`Delete keyframes after frame ${value} before shortening the timeline.`); return; }
  change(() => { state.project.timeline.end = value; state.frame = Math.min(state.frame, value); });
});
$('#key-markers').addEventListener('click', (event) => { const button = event.target.closest('[data-frame]'); if (button) { stopPlayback(); setFrame(Number(button.dataset.frame)); } });
$('#play').addEventListener('click', togglePlayback); $('#first-frame').addEventListener('click', () => { stopPlayback(); setFrame(0); }); $('#last-frame').addEventListener('click', () => { stopPlayback(); setFrame(state.project.timeline.end); });
$('#add-key').addEventListener('click', addKey); $('#delete-key').addEventListener('click', removeKey);
$('#new-project').addEventListener('click', newProject); $('#open-project').addEventListener('click', openProject);
$('#save-project').addEventListener('click', () => saveProject()); $('#save-as').addEventListener('click', () => saveProject(true));
for (const button of $$('[data-export]')) button.addEventListener('click', () => exportFile(button.dataset.export));
for (const button of $$('.menu-popover button')) button.addEventListener('click', () => { button.closest('details').open = false; });
document.addEventListener('click', (event) => { for (const menu of $$('details.menu[open]')) if (!menu.contains(event.target)) menu.open = false; });
$('#file-input').addEventListener('change', async (event) => { const file = event.target.files?.[0]; if (!file) return; if (file.size > 10 * 1024 * 1024) { say('Project file is too large.'); return; } await loadText(await file.text()); });
$('#help').addEventListener('click', () => $('#help-dialog').showModal()); $('#close-help').addEventListener('click', () => $('#help-dialog').close());
$('#open-updates').addEventListener('click', () => { renderUpdates(updateView); $('#updates-dialog').showModal(); $('#updates-close').focus(); });
$('#updates-close').addEventListener('click', () => $('#updates-dialog').close());
$('#updates-dialog').addEventListener('cancel', (event) => { if (updateView.phase === 'installing') event.preventDefault(); });
$('#updates-dialog').addEventListener('close', () => $('#file-menu summary').focus());
$('#updates-check').addEventListener('click', async () => { try { renderUpdates(await window.forma.updates.check()); } catch { renderUpdates({ ...updateView, phase: 'error' }); } });
$('#updates-download').addEventListener('click', async () => { try { renderUpdates(await window.forma.updates.download()); } catch { renderUpdates({ ...updateView, phase: 'error' }); } });
$('#updates-install').addEventListener('click', installUpdate);
$('#updates-auto').addEventListener('change', async (event) => {
  event.target.disabled = true;
  try { renderUpdates(await window.forma.updates.setAutoCheck(event.target.checked)); }
  catch { renderUpdates(updateView); $('#updates-status').textContent = 'Could not save the update preference. Please try again.'; }
});
if (window.forma?.updates) {
  window.forma.updates.onChange(renderUpdates);
  window.forma.updates.state().then(renderUpdates).catch(() => renderUpdates(updateView));
} else renderUpdates(updateView);
document.addEventListener('keydown', (event) => {
  if (document.querySelector('dialog[open]')) return;
  const key = event.key.toLowerCase(), mod = event.ctrlKey || event.metaKey;
  const editing = event.target.matches('input, select, textarea') || event.target.isContentEditable;
  if (mod && ['s', 'o', 'n'].includes(key)) {
    event.preventDefault();
    // Commit a focused property before saving or checking for unsaved work.
    if (editing) event.target.blur();
    if (key === 's') saveProject(event.shiftKey);
    else if (key === 'o') openProject();
    else newProject();
    return;
  }
  // Keep ordinary text-editing shortcuts and native button activation.
  if (editing) return;
  if (!mod && key === ' ' && event.target.closest('button, summary, a, [role="button"]')) return;
  if (!event.altKey && !event.metaKey && !event.shiftKey) {
    const views = { Numpad1: ['front', 'back'], Numpad3: ['right', 'left'], Numpad7: ['top', 'bottom'] };
    if (views[event.code]) { event.preventDefault(); state.viewport?.setView(views[event.code][event.ctrlKey ? 1 : 0]); return; }
    if (event.code === 'Numpad5' && !event.ctrlKey) { event.preventDefault(); toggleProjection(); return; }
  }
  if (state.meshEdit && !mod) {
    if (key === 'escape') { event.preventDefault(); exitMeshMode(); return; }
    if (key === '1' || key === '3') { event.preventDefault(); setMeshComponent(key === '1' ? 'vertex' : 'face'); return; }
    if (key === 'o' && state.meshEdit.component === 'vertex') {
      event.preventDefault(); setProportional({ enabled: !state.proportional.enabled });
      say(state.proportional.enabled ? 'Proportional vertex editing on.' : 'Proportional vertex editing off.'); return;
    }
    if (key === 'e' || key === 'i') { event.preventDefault(); applyFaceOperation(key === 'e' ? 'extrude' : 'inset'); return; }
    if (key === 'delete' || ['q', 'g', 'r', 's'].includes(key)) { event.preventDefault(); say('Exit mesh edit mode to use object tools.'); return; }
  }
  if (state.meshEdit && mod && key === 'd') { event.preventDefault(); say('Exit mesh edit mode to duplicate the object.'); return; }
  if (mod && key === 'z') { event.preventDefault(); event.shiftKey ? redo() : undo(); }
  else if (mod && key === 'y') { event.preventDefault(); redo(); }
  else if (mod && key === 'd') { event.preventDefault(); duplicateObject(); }
  else if (!mod && key === 'delete') { event.preventDefault(); deleteObject(); }
  else if (!mod && key === 'q') setTool('select');
  else if (!mod && key === 'g') setTool('translate');
  else if (!mod && key === 'r') setTool('rotate');
  else if (!mod && key === 's') setTool('scale');
  else if (!mod && key === 'f') state.viewport?.frameSelected();
  else if (!mod && key === ' ') { event.preventDefault(); togglePlayback(); }
});
window.addEventListener('beforeunload', (event) => { if (isDirty() && !allowUpdateClose) { event.preventDefault(); event.returnValue = ''; } });
