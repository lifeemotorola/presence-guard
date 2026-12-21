import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeBackground, makeFlatMatte } from '../src/flat-background.js';
import { latestPageUrl } from '../src/updates.js';

function blank(width, height, color = [250, 250, 250, 255]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set(color, i * 4);
  return data;
}
function rect(data, width, x, y, w, h, color) {
  for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++) data.set(color, (row * width + col) * 4);
}
function alpha(mask, width, x, y) { return mask[(y * width + x) * 4 + 3]; }

test('auto recognizes a flat design with disconnected marks, but not one large subject', () => {
  const w = 80, h = 80;
  const graphic = blank(w, h);
  rect(graphic, w, 10, 15, 8, 20, [0, 0, 0, 255]);
  rect(graphic, w, 30, 15, 8, 20, [10, 10, 10, 255]);
  rect(graphic, w, 50, 15, 8, 20, [230, 180, 20, 255]);
  const result = analyzeBackground(graphic, w, h);
  assert.deepEqual(result.background, [250, 250, 250]);
  assert.equal(result.graphic, true);
  const oneSubject = blank(w, h);
  rect(oneSubject, w, 20, 15, 35, 40, [10, 10, 10, 255]);
  assert.equal(analyzeBackground(oneSubject, w, h).graphic, false);
  const transparent = blank(w, h, [0, 0, 0, 0]);
  rect(transparent, w, 25, 25, 25, 25, [20, 30, 40, 255]);
  assert.equal(analyzeBackground(transparent, w, h).transparent, true);
});

test('full-resolution matte removes a noisy solid background but keeps tiny stars and fine strands', () => {
  const w = 40, h = 30;
  const input = blank(w, h);
  rect(input, w, 5, 5, 6, 12, [0, 0, 0, 255]);
  rect(input, w, 20, 8, 1, 1, [240, 210, 80, 255]); // disconnected star
  rect(input, w, 28, 5, 1, 12, [30, 30, 30, 255]); // fine feather strand
  rect(input, w, 18, 16, 1, 1, [252, 251, 250, 255]); // background/JPEG noise
  // Antialiasing beside the dark mark should lose the white background tint.
  rect(input, w, 11, 7, 1, 1, [200, 200, 200, 255]);
  const { mask, foreground } = makeFlatMatte(input, w, h, [250, 250, 250], 12);
  assert.equal(alpha(mask, w, 0, 0), 0);
  assert.equal(alpha(mask, w, 18, 16), 0);
  assert.equal(alpha(mask, w, 7, 7), 255);
  assert.equal(alpha(mask, w, 20, 8), 255);
  assert.equal(alpha(mask, w, 28, 10), 255);
  assert.ok(alpha(mask, w, 11, 7) > 0 && alpha(mask, w, 11, 7) < 100);
  assert.ok(foreground[(7 * w + 11) * 4] < 50, 'edge color is un-matted');
});

test('matte validates dimensions and latest-version URLs preserve the site', () => {
  assert.throws(() => makeFlatMatte(new Uint8ClampedArray(4), 2, 2, [255, 255, 255]), /Invalid/);
  assert.throws(() => makeFlatMatte(new Uint8ClampedArray(4), 1, 1, [255, 255, 255], 51), /Invalid/);
  assert.equal(latestPageUrl('https://example.org/cutbloom/?choice=photo#editor', 123), 'https://example.org/cutbloom/?choice=photo&updated=123#editor');
});
