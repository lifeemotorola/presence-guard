/* Forma Studio solid modeling operations. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
import * as THREE from 'three';
import { faceNormal, triangulateFace, validateMesh, MAX_MESH_VERTICES, MAX_MESH_FACES } from './mesh.js';

// Boolean work is run in a separate, time-limited worker. These limits also
// prevent an ordinary project from accidentally requesting enormous results.
export const MAX_SOLID_TRIANGLES = 3000;
export const MAX_BEVEL_FACES = 512;
export const MAX_BEVEL_EDGES = 80;

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const subtract = (a, b) => a.map((value, axis) => value - b[axis]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function matrixFor(value) {
  if (!value || !['position', 'rotation', 'scale'].every((key) => Array.isArray(value[key]) && value[key].length === 3 && value[key].every(Number.isFinite)) || value.scale.some((v) => v <= 0)) {
    throw new Error('The object transform is invalid.');
  }
  const rotation = new THREE.Euler(...value.rotation.map((degrees) => degrees * Math.PI / 180), 'XYZ');
  return new THREE.Matrix4().compose(new THREE.Vector3(...value.position), new THREE.Quaternion().setFromEuler(rotation), new THREE.Vector3(...value.scale));
}

// The operand is converted into the target's local coordinates at the current
// frame. Keeping the result local lets the target keep its existing transform.
export function relativeMatrix(targetTransform, operandTransform) {
  return matrixFor(targetTransform).invert().multiply(matrixFor(operandTransform));
}

function inputSolid(engine, input, matrix = null) {
  const mesh = validateMesh(input);
  const triangles = [];
  for (let index = 0; index < mesh.faces.length; index++) {
    for (const triangle of triangulateFace(mesh, index)) {
      if (triangles.length / 3 >= MAX_SOLID_TRIANGLES) throw new Error(`Solid tools accept at most ${MAX_SOLID_TRIANGLES} triangles per input.`);
      triangles.push(...triangle);
    }
  }
  const point = new THREE.Vector3(), vertices = [];
  for (const vertex of mesh.vertices) {
    point.fromArray(vertex);
    if (matrix) point.applyMatrix4(matrix);
    const coordinates = point.toArray();
    if (coordinates.some((value) => !Number.isFinite(value) || Math.abs(value) > 1000000)) throw new Error('Objects are too far apart or their scales are too different for a solid operation.');
    vertices.push(...coordinates);
  }
  let result;
  try {
    result = new engine.Manifold(new engine.Mesh64({ numProp: 3, vertProperties: new Float64Array(vertices), triVerts: new Uint32Array(triangles) }));
    if (result.isEmpty() || !Number.isFinite(result.volume()) || result.volume() <= 1e-12) throw new Error('Solid tools need a closed solid with outward-facing normals and nonzero volume.');
    return result;
  } catch (error) {
    result?.delete();
    if (error?.code === 'NotManifold') throw new Error('Solid tools need a closed, consistently wound mesh without holes.');
    throw error;
  }
}

// Manifold may duplicate property vertices at boundaries. Apply its explicit
// merge map instead of welding arbitrary positions: distinct touching parts
// must stay distinct. The result is ordinary version-2 Forma mesh data.
function outputMesh(solid) {
  if (solid.isEmpty()) throw new Error('The operation produced an empty solid. Nothing was changed.');
  if (solid.numTri() > MAX_MESH_FACES || solid.numVert() > MAX_MESH_VERTICES) throw new Error('The result exceeds Forma’s editable mesh limits. Try simpler shapes.');
  const mesh = solid.getMesh64();
  if (mesh.numVert > MAX_MESH_VERTICES * 4 || mesh.numTri > MAX_MESH_FACES) throw new Error('The result exceeds Forma’s editable mesh limits. Try simpler shapes.');
  const parents = Array.from({ length: mesh.numVert }, (_, index) => index);
  const root = (index) => {
    while (parents[index] !== index) { parents[index] = parents[parents[index]]; index = parents[index]; }
    return index;
  };
  for (let i = 0; i < mesh.mergeFromVert.length; i++) {
    const from = mesh.mergeFromVert[i], to = mesh.mergeToVert[i];
    if (from >= parents.length || to >= parents.length) throw new Error('The solid result has an invalid vertex map.');
    parents[root(from)] = root(to);
  }
  const vertices = [], faces = [], remap = new Map();
  for (let i = 0; i < mesh.triVerts.length; i += 3) {
    const face = [];
    for (let corner = 0; corner < 3; corner++) {
      const original = mesh.triVerts[i + corner];
      if (original >= parents.length) throw new Error('The solid result has an invalid triangle.');
      const index = root(original);
      if (!remap.has(index)) {
        const offset = index * mesh.numProp;
        remap.set(index, vertices.length);
        vertices.push(Array.from(mesh.vertProperties.slice(offset, offset + 3)));
      }
      face.push(remap.get(index));
    }
    faces.push(face);
  }
  try { return validateMesh({ vertices, faces }); }
  catch { throw new Error('The result contains geometry outside Forma’s limits or triangles too small to edit. Nothing was changed.'); }
}

// Inputs must be closed, consistently oriented solids without self-crossings.
// The geometry library rejects topological holes but is not a full self-
// intersection validator; the caller should still work on clean meshes.
export function booleanSolid(engine, targetMesh, operandMesh, targetTransform, operandTransform, operation) {
  if (!['union', 'subtract', 'intersect'].includes(operation)) throw new Error('Choose a valid Boolean operation.');
  let target, operand, result;
  try {
    target = inputSolid(engine, targetMesh);
    operand = inputSolid(engine, operandMesh, relativeMatrix(targetTransform, operandTransform));
    result = operation === 'union' ? target.add(operand) : operation === 'subtract' ? target.subtract(operand) : target.intersect(operand);
    return outputMesh(result);
  } finally { result?.delete(); operand?.delete(); target?.delete(); }
}

// Both halves are capped solids in the original object's local coordinates.
export function splitSolid(engine, mesh, axis, offset) {
  if (!['x', 'y', 'z'].includes(axis) || !Number.isFinite(offset) || Math.abs(offset) > 1000) throw new Error('Choose an axis and a plane offset between -1000 and 1000 local units.');
  let source, halves;
  try {
    source = inputSolid(engine, mesh);
    const normal = axis === 'x' ? [1, 0, 0] : axis === 'y' ? [0, 1, 0] : [0, 0, 1];
    halves = source.splitByPlane(normal, offset);
    if (halves.some((half) => half.isEmpty())) throw new Error('The plane must pass through the solid so both halves have volume.');
    return { positive: outputMesh(halves[0]), negative: outputMesh(halves[1]) };
  } finally { halves?.forEach((half) => half.delete()); source?.delete(); }
}

// Convex hull works from points, so an open mesh can be used, but at least four
// non-coplanar points are necessary. Holes and concavities are intentionally lost.
export function convexHull(engine, input) {
  const mesh = validateMesh(input);
  let result;
  try {
    result = engine.Manifold.hull(mesh.vertices);
    if (result.isEmpty() || result.volume() <= 1e-12) throw new Error('Convex hull needs at least four non-coplanar vertices.');
    return outputMesh(result);
  } finally { result?.delete(); }
}

function bevelPlanes(mesh, width) {
  if (!Number.isFinite(width) || width < 0.001 || width > 20) throw new Error('Bevel width must be between 0.001 and 20 local units.');
  if (mesh.faces.length > MAX_BEVEL_FACES) throw new Error(`Edge bevel supports at most ${MAX_BEVEL_FACES} faces. Use a simpler convex solid.`);
  const normals = mesh.faces.map((_face, index) => faceNormal(mesh, index));
  const extent = Math.max(1, ...mesh.vertices.map((vertex) => Math.hypot(...vertex)));
  const tolerance = extent * 1e-8;
  const edges = new Map();
  for (const [faceIndex, face] of mesh.faces.entries()) {
    const normal = normals[faceIndex], anchor = mesh.vertices[face[0]];
    for (const index of face) if (Math.abs(dot(normal, subtract(mesh.vertices[index], anchor))) > tolerance) throw new Error('Edge bevel needs planar faces on a convex solid.');
    for (const vertex of mesh.vertices) if (dot(normal, subtract(vertex, anchor)) > tolerance) throw new Error('Edge bevel currently supports outward-facing convex solids only.');
    for (let i = 0; i < face.length; i++) {
      const a = face[i], b = face[(i + 1) % face.length], c = face[(i + 2) % face.length];
      const turn = dot(cross(subtract(mesh.vertices[b], mesh.vertices[a]), subtract(mesh.vertices[c], mesh.vertices[b])), normal);
      if (turn < -tolerance) throw new Error('Edge bevel needs convex, non-crossing faces.');
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      if (!edges.has(key)) edges.set(key, []);
      edges.get(key).push({ a, b, faceIndex });
    }
  }
  const planes = [];
  let shortest = Infinity;
  for (const pair of edges.values()) {
    if (pair.length !== 2 || pair[0].a !== pair[1].b || pair[0].b !== pair[1].a) throw new Error('Edge bevel needs a closed, consistently wound solid.');
    const first = pair[0], n1 = normals[first.faceIndex], n2 = normals[pair[1].faceIndex];
    const cosine = Math.max(-1, Math.min(1, dot(n1, n2)));
    if (cosine > 1 - 1e-8) continue; // a triangulation seam, not a sharp edge
    if (cosine < -1 + 1e-8) throw new Error('Edge bevel cannot process opposing faces.');
    const sum = n1.map((value, axis) => value + n2[axis]);
    const length = Math.hypot(...sum), bisector = sum.map((value) => value / length);
    shortest = Math.min(shortest, Math.hypot(...subtract(mesh.vertices[first.a], mesh.vertices[first.b])));
    const distance = dot(bisector, mesh.vertices[first.a]) - width * Math.sqrt((1 - cosine) / 2);
    planes.push({ normal: bisector.map((value) => -value), offset: -distance });
  }
  if (!planes.length) throw new Error('No sharp edges were found to bevel.');
  if (planes.length > MAX_BEVEL_EDGES) throw new Error(`Edge bevel supports at most ${MAX_BEVEL_EDGES} sharp edges. Use a simpler convex solid.`);
  if (width >= shortest * 0.49) throw new Error('Bevel width is too large for the shortest sharp edge.');
  return planes;
}

// Chamfer every sharp edge of a simple convex solid by intersecting it with
// planes inset by the requested distance along the adjacent faces. Unlike a
// rounded multi-segment bevel this produces flat chamfer surfaces.
export function bevelSolid(engine, input, width) {
  const mesh = validateMesh(input), planes = bevelPlanes(mesh, width);
  let result;
  try {
    result = inputSolid(engine, mesh);
    for (const plane of planes) {
      const next = result.trimByPlane(plane.normal, plane.offset);
      result.delete();
      result = next;
    }
    return outputMesh(result);
  } finally { result?.delete(); }
}
