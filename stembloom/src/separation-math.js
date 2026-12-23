/* Long songs are processed in bounded, overlapping blocks. */
export function blockStarts(length, blockSize, overlap) {
  if (![length, blockSize, overlap].every(Number.isSafeInteger) || length < 1 || blockSize < 1 || overlap < 0 || overlap >= blockSize / 2) throw new Error('Invalid separation block settings.');
  const starts = [0];
  while (starts[starts.length - 1] + blockSize < length) starts.push(starts[starts.length - 1] + blockSize - overlap);
  return starts;
}
export function blendBlock(output, input, start, overlap, first = false) {
  if (!(output instanceof Float32Array) || !(input instanceof Float32Array) || !Number.isSafeInteger(start) || start < 0 || start + input.length > output.length || !Number.isSafeInteger(overlap) || overlap < 0) throw new Error('Invalid separation block.');
  if (first) { output.set(input, start); return; }
  // Complementary linear weights prevent doubling at each block boundary.
  const fade = Math.min(overlap, input.length);
  for (let i = 0; i < fade; i++) {
    const weight = (i + 1) / (fade + 1);
    output[start + i] = output[start + i] * (1 - weight) + input[i] * weight;
  }
  output.set(input.subarray(fade), start + fade);
}
