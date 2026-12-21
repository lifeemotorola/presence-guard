import { makeFlatMatte } from './flat-background.js';

self.onmessage = (event) => {
  try {
    const { pixels, width, height, background, tolerance } = event.data;
    const { foreground, mask } = makeFlatMatte(new Uint8ClampedArray(pixels), width, height, background, tolerance);
    self.postMessage({ foreground: foreground.buffer, mask: mask.buffer }, [foreground.buffer, mask.buffer]);
  } catch (error) {
    self.postMessage({ error: error?.message || 'Could not remove the solid background.' });
  }
};
