/* Forma Studio solid modeling tests. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
import test from 'node:test';
import assert from 'node:assert/strict';
import Module from 'manifold-3d';
import { createCubeMesh, createPlaneMesh, subdivideMesh, triangulateMesh, validateMesh } from '../app/mesh.js';
import { booleanSolid, splitSolid, bevelSolid, convexHull, MAX_SOLID_TRIANGLES } from '../app/solid.js';
import { createObject, createStarterProject, transform, validateProject } from '../app/model.js';

const engine = await Module();
engine.setup();
const identity = transform([0, 0, 0]);
const clone = (value) => JSON.parse(JSON.stringify(value));
const close = (actual, expected, tolerance = 1e-8) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} != ${expected}`);
function volume(mesh) {
  let sum = 0;
  for (const face of mesh.faces) {
    assert.equal(face.length, 3);
    const [a, b, c] = face.map((index) => mesh.vertices[index]);
    sum += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return sum;
}
function assertClosed(mesh) {
  const edges = new Map();
  for (const face of mesh.faces) for (let i = 0; i < face.length; i++) {
    const a = face[i], b = face[(i + 1) % face.length];
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    const uses = edges.get(key) || [];
    uses.push(a < b ? 1 : -1); edges.set(key, uses);
  }
  for (const [edge, uses] of edges) assert.deepEqual(uses.sort(), [-1, 1], `closed oriented edge ${edge}`);
}

test('union, difference and intersection produce closed geometry with the expected volumes', () => {
  const a = createCubeMesh(), b = createCubeMesh(), original = clone(a);
  const shifted = transform([0.5, 0, 0]);
  const union = booleanSolid(engine, a, b, identity, shifted, 'union');
  const difference = booleanSolid(engine, a, b, identity, shifted, 'subtract');
  const intersection = booleanSolid(engine, a, b, identity, shifted, 'intersect');
  close(volume(union), 3.724); close(volume(difference), 0.98); close(volume(intersection), 1.764);
  for (const result of [union, difference, intersection]) { assertClosed(result); assert.deepEqual(validateMesh(result), result); }
  assert.deepEqual(a, original); assert.deepEqual(b, original);
});

test('Boolean placement uses each object’s evaluated rotation, translation and scale', () => {
  const a = createCubeMesh(), b = createCubeMesh();
  const target = transform([5, 2, -1], [0, 0, 90], [2, 1, 1]);
  const operand = transform([5, 3, -1], [0, 0, 90], [2, 1, 1]);
  const result = booleanSolid(engine, a, b, target, operand, 'subtract');
  close(volume(result), 0.98);
  assertClosed(result);
});

test('solid split creates two capped halves in local space without touching the source', () => {
  const mesh = createCubeMesh(), original = clone(mesh);
  const { positive, negative } = splitSolid(engine, mesh, 'x', 0);
  close(volume(positive), 1.372); close(volume(negative), 1.372);
  assert.ok(positive.vertices.every((vertex) => vertex[0] >= -1e-10));
  assert.ok(negative.vertices.every((vertex) => vertex[0] <= 1e-10));
  assertClosed(positive); assertClosed(negative); assert.deepEqual(mesh, original);
  assert.throws(() => splitSolid(engine, mesh, 'x', 3), /plane must pass through/i);
  assert.throws(() => splitSolid(engine, mesh, 'bad', 0), /axis/);
  assert.throws(() => splitSolid(engine, mesh, 'x', NaN), /offset/);
  assert.deepEqual(mesh, original);
});

test('edge bevel creates a closed chamfer on a convex cube, including triangulated input', () => {
  const mesh = createCubeMesh(), original = clone(mesh);
  const result = bevelSolid(engine, mesh, 0.2);
  close(volume(result), 2.456);
  assert.ok(result.faces.length > 12);
  assertClosed(result); assert.deepEqual(mesh, original);
  const triangulated = bevelSolid(engine, triangulateMesh(mesh), 0.2);
  close(volume(triangulated), volume(result));
  assertClosed(triangulated);
  assert.throws(() => bevelSolid(engine, mesh, 1), /too large/);
  assert.throws(() => bevelSolid(engine, mesh, 0), /width/);
  assert.throws(() => bevelSolid(engine, createPlaneMesh(), 0.1), /closed|convex/i);
});

test('convex hull closes an open cube but rejects coplanar points', () => {
  const open = createCubeMesh(); open.faces.pop();
  const hull = convexHull(engine, open);
  close(volume(hull), 2.744); assertClosed(hull);
  assert.throws(() => convexHull(engine, createPlaneMesh()), /non-coplanar/);
});

test('solid tools reject open, inverted and excessive input or empty results atomically', () => {
  const cube = createCubeMesh(), open = createPlaneMesh(), before = clone(cube);
  assert.throws(() => booleanSolid(engine, cube, open, identity, identity, 'subtract'), /closed|wound/i);
  const inverted = clone(cube); inverted.faces.forEach((face) => face.reverse());
  assert.throws(() => splitSolid(engine, inverted, 'x', 0), /outward|volume/);
  assert.throws(() => booleanSolid(engine, cube, cube, identity, transform([10, 0, 0]), 'intersect'), /empty solid/);
  assert.throws(() => booleanSolid(engine, cube, cube, identity, identity, 'invalid'), /Boolean operation/);
  let dense = cube;
  for (let i = 0; i < 4; i++) dense = subdivideMesh(dense);
  assert.ok(dense.faces.length * 2 > MAX_SOLID_TRIANGLES);
  assert.throws(() => splitSolid(engine, dense, 'x', 0), /at most .* triangles/);
  assert.deepEqual(cube, before);
});

test('result geometry stays compatible with ordinary version-2 Forma projects', () => {
  const scene = createStarterProject(), item = createObject('cube', 'solid-result');
  item.type = 'mesh'; item.mesh = splitSolid(engine, createCubeMesh(), 'y', 0.2).positive; item.shading = 'flat';
  scene.objects = [item];
  assert.deepEqual(validateProject(JSON.parse(JSON.stringify(scene))), scene);
});
