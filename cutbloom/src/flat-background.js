// Full-resolution solid-background removal for lettering and illustrations.
// Unlike a salient-object model this does not discard disconnected details.
// AGPL-3.0-only; see LICENSE.md.

function difference(data, offset, background) {
  return Math.max(
    Math.abs(data[offset] - background[0]),
    Math.abs(data[offset + 1] - background[1]),
    Math.abs(data[offset + 2] - background[2]),
  );
}

function median(values) {
  values.sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)];
}

// Analyze a small, already-resized copy, not the original-resolution image.
// Require a fairly uniform border AND many separate marks before automatically
// choosing this mode. A person or product on a white backdrop should normally
// go through the photo model instead. Users can override the choice.
export function analyzeBackground(data, width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2 || data.length !== width * height * 4) {
    throw new Error('Invalid image for background analysis.');
  }
  const border = [];
  const add = (x, y) => {
    const index = (y * width + x) * 4;
    if (data[index + 3] >= 240) border.push(index);
  };
  for (let x = 0; x < width; x++) { add(x, 0); add(x, height - 1); }
  for (let y = 1; y < height - 1; y++) { add(0, y); add(width - 1, y); }

  const pixels = width * height;
  let transparent = 0;
  for (let i = 0; i < pixels; i++) if (data[i * 4 + 3] < 16) transparent++;
  if (border.length < (width + height) && transparent > pixels * 0.25) {
    return { background: [255, 255, 255], graphic: false, transparent: true };
  }
  if (!border.length) return { background: [255, 255, 255], graphic: false, transparent: false };
  const background = [0, 1, 2].map((channel) => median(border.map((offset) => data[offset + channel])));
  const uniformBorder = border.filter((offset) => difference(data, offset, background) <= 18).length / border.length;
  const foreground = new Uint8Array(pixels);
  let flat = 0;
  let foregroundCount = 0;
  for (let i = 0; i < pixels; i++) {
    const offset = i * 4;
    if (data[offset + 3] < 16) continue;
    const distance = difference(data, offset, background);
    if (distance <= 14) flat++;
    if (distance > 35) { foreground[i] = 1; foregroundCount++; }
  }

  // Count independent, visible marks in a bounded analysis image. One-pixel
  // JPEG noise must not by itself switch a photo into graphic mode.
  const queue = new Int32Array(pixels);
  let components = 0;
  for (let i = 0; i < pixels; i++) {
    if (!foreground[i]) continue;
    let head = 0, tail = 0;
    queue[tail++] = i; foreground[i] = 0;
    while (head < tail) {
      const point = queue[head++], x = point % width, y = Math.floor(point / width);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if ((!dx && !dy) || x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) continue;
        const next = (y + dy) * width + x + dx;
        if (foreground[next]) { foreground[next] = 0; queue[tail++] = next; }
      }
    }
    if (tail >= 3) components++;
  }
  return {
    background,
    graphic: uniformBorder >= 0.9 && flat / pixels >= 0.5 && foregroundCount / pixels >= 0.005 && foregroundCount / pixels <= 0.4 && components >= 3,
    transparent: false,
  };
}

// data is a disposable ImageData buffer. The returned colors remove the
// background tint from partly transparent edge pixels; alpha remains in a
// separate mask so Erase/Restore and undo still work as usual.
export function makeFlatMatte(data, width, height, background, tolerance = 12) {
  const count = width * height;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      data.length !== count * 4 || !Array.isArray(background) || background.length !== 3 ||
      background.some((value) => !Number.isFinite(value) || value < 0 || value > 255) ||
      !Number.isFinite(tolerance) || tolerance < 0 || tolerance > 50) {
    throw new Error('Invalid solid-background removal input.');
  }
  const distances = new Uint8Array(count);
  const horizontal = new Uint8Array(count);
  const mask = new Uint8ClampedArray(count * 4);
  for (let i = 0; i < count; i++) distances[i] = difference(data, i * 4, background);

  // A five-pixel neighborhood estimates local foreground contrast without
  // scaling away hairline strokes or tiny disconnected marks.
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let value = distances[row + x];
      for (let dx = -2; dx <= 2; dx++) if (x + dx >= 0 && x + dx < width) value = Math.max(value, distances[row + x + dx]);
      horizontal[row + x] = value;
    }
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const index = y * width + x, offset = index * 4, distance = distances[index];
    let localMax = horizontal[index];
    for (let dy = -2; dy <= 2; dy++) if (y + dy >= 0 && y + dy < height) localMax = Math.max(localMax, horizontal[(y + dy) * width + x]);
    let alpha = distance <= tolerance ? 0 : Math.min(1, (distance - tolerance) / Math.max(1, localMax - tolerance));
    // Preserve light colored marks such as gold stars, rather than treating
    // all pale colors as gray antialiasing against the background.
    const chroma = Math.max(data[offset], data[offset + 1], data[offset + 2]) - Math.min(data[offset], data[offset + 1], data[offset + 2]);
    if (alpha && chroma > 8) alpha = Math.max(alpha, Math.min(1, (chroma - 8) / 24));
    mask[offset] = mask[offset + 1] = mask[offset + 2] = 255;
    mask[offset + 3] = Math.round(alpha * 255);
    if (alpha > 0.02 && alpha < 0.999) {
      for (let channel = 0; channel < 3; channel++) {
        data[offset + channel] = Math.max(0, Math.min(255, Math.round((data[offset + channel] - background[channel] * (1 - alpha)) / alpha)));
      }
    }
  }
  return { foreground: data, mask };
}
