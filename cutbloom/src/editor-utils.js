// CutBloom editor helpers. AGPL-3.0-only.
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_PIXELS = 12_000_000;
export const MAX_SIDE = 6000;
export const ACCEPTED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export function validateFile(file) {
  if (!file) return 'Choose an image to get started.';
  if (!ACCEPTED_TYPES.has(file.type)) return 'Choose a JPG, PNG, or WebP image.';
  if (file.size <= 0) return 'This file is empty. Choose another image.';
  if (file.size > MAX_FILE_BYTES) return 'Choose an image smaller than 20 MB.';
  return '';
}

export function validateDimensions(width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) return 'This image has invalid dimensions.';
  if (width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) {
    return 'For this version, use an image under 12 megapixels and 6,000 pixels per side.';
  }
  return '';
}

export function historyLimit(width, height, byteBudget = 48 * 1024 * 1024) {
  return Math.max(1, Math.min(12, Math.floor(byteBudget / Math.max(1, width * height * 4))));
}

export function outputFilename(name) {
  const base = String(name || 'image').replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').trim().slice(0, 100) || 'image';
  return `${base}-cutbloom.png`;
}

export function formatDimensions(width, height) {
  return `${width.toLocaleString('en-US')} × ${height.toLocaleString('en-US')} px`;
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function progressLabel(key, current, total) {
  const fraction = total > 0 ? clamp(current / total, 0, 1) : 0;
  if (key.startsWith('fetch:/models/')) return { title: 'Downloading the AI model', percent: Math.round(fraction * 78), detail: 'This larger download happens the first time.' };
  if (key.startsWith('fetch:/onnxruntime-web/')) return { title: 'Preparing the remover', percent: 78 + Math.round(fraction * 12), detail: 'Almost ready to make your cutout.' };
  if (key.startsWith('compute:')) return { title: 'Finding your subject', percent: current ? 99 : 92, detail: 'This runs on your device, not on our server.' };
  return { title: 'Preparing your image', percent: 4, detail: 'Your photo stays on this device.' };
}
