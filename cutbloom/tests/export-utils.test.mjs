import test from 'node:test';
import assert from 'node:assert/strict';
import { coverRectangle, findVisibleBounds, scaledDimensions } from '../src/export-utils.js';

function contextFor(width, height, points) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (const [x, y, alpha] of points) pixels[(y * width + x) * 4 + 3] = alpha;
  return {
    getImageData(x, y, w, h) {
      assert.equal(x, 0); assert.equal(w, width);
      return { data: pixels.slice(y * width * 4, (y + h) * width * 4) };
    },
  };
}

test('trimming keeps faint and disconnected details, including at canvas edges', () => {
  const context = contextFor(10, 8, [[3, 2, 255], [8, 1, 1], [1, 6, 160]]);
  assert.deepEqual(findVisibleBounds(context, 10, 8), { x: 1, y: 1, width: 8, height: 6 });
  assert.deepEqual(findVisibleBounds(context, 10, 8, 2), { x: 0, y: 0, width: 10, height: 8 });
  assert.deepEqual(findVisibleBounds(contextFor(4, 3, [[0, 2, 1]]), 4, 3), { x: 0, y: 2, width: 1, height: 1 });
  assert.equal(findVisibleBounds(contextFor(4, 3, []), 4, 3), null);
  assert.throws(() => findVisibleBounds(context, 10, 8, -1));
});

test('trimming scans multiple strips rather than only the first part of a large image', () => {
  const context = contextFor(1000, 300, [[4, 1, 255], [999, 299, 1]]);
  assert.deepEqual(findVisibleBounds(context, 1000, 300), { x: 4, y: 1, width: 996, height: 299 });
});

test('PNG size and background cover calculations preserve their intended geometry', () => {
  assert.deepEqual(scaledDimensions(160, 155, 50), { width: 80, height: 78 });
  assert.deepEqual(scaledDimensions(1, 1, 25), { width: 1, height: 1 });
  assert.throws(() => scaledDimensions(10, 10, 0));
  assert.deepEqual(coverRectangle(200, 100, 100, 100), { x: -50, y: 0, width: 200, height: 100 });
  assert.deepEqual(coverRectangle(100, 200, 100, 100), { x: 0, y: -50, width: 100, height: 200 });
  assert.throws(() => coverRectangle(0, 100, 100, 100));
});
