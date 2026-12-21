// Helpers for non-destructive PNG export. AGPL-3.0-only.

// Measure the composited cutout *before* adding a background. Scan in small
// strips so large images do not require another full-resolution pixel buffer.
// Every nonzero alpha counts: disconnected stars and faint edges are content.
export function findVisibleBounds(context, width, height, padding = 0) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      !Number.isInteger(padding) || padding < 0 || padding > 256) {
    throw new Error('Invalid export dimensions or padding.');
  }
  let left = width, right = -1, top = height, bottom = -1;
  const rowsPerStrip = Math.max(1, Math.floor((1024 * 1024) / (width * 4)));
  for (let start = 0; start < height; start += rowsPerStrip) {
    const rows = Math.min(rowsPerStrip, height - start);
    const pixels = context.getImageData(0, start, width, rows).data;
    for (let y = 0; y < rows; y++) {
      const row = y * width * 4;
      for (let x = 0; x < width; x++) {
        if (pixels[row + x * 4 + 3] === 0) continue;
        if (x < left) left = x;
        if (x > right) right = x;
        if (start + y < top) top = start + y;
        if (start + y > bottom) bottom = start + y;
      }
    }
  }
  if (right < 0) return null;
  left = Math.max(0, left - padding);
  top = Math.max(0, top - padding);
  right = Math.min(width - 1, right + padding);
  bottom = Math.min(height - 1, bottom + padding);
  return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

export function scaledDimensions(width, height, percent) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      !Number.isFinite(percent) || percent <= 0 || percent > 100) {
    throw new Error('Invalid export size.');
  }
  return { width: Math.max(1, Math.round(width * percent / 100)), height: Math.max(1, Math.round(height * percent / 100)) };
}

// CSS object-fit: cover, expressed as a canvas destination rectangle.
export function coverRectangle(sourceWidth, sourceHeight, width, height) {
  if (![sourceWidth, sourceHeight, width, height].every((value) => Number.isFinite(value) && value > 0)) {
    throw new Error('Invalid background image dimensions.');
  }
  const scale = Math.max(width / sourceWidth, height / sourceHeight);
  const drawWidth = sourceWidth * scale, drawHeight = sourceHeight * scale;
  return { x: (width - drawWidth) / 2, y: (height - drawHeight) / 2, width: drawWidth, height: drawHeight };
}
