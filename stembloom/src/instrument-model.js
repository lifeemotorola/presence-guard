/* Contract for the local five-head MVSep Mega 53 model. */
export const INSTRUMENT_STEMS = ['drums', 'piano', 'guitar', 'violin', 'flute'];
export const INSTRUMENT_MODEL_SIZE = 217553438;
export const INSTRUMENT_MODEL_HASH = 'ae42375edd4cbe0e94844caa6f8a8525df73dbdde2522df7ffd4347ee0d34df1';
export const INSTRUMENT_SAMPLE_RATE = 44100;
export const INSTRUMENT_WINDOW = 131072;
export const INSTRUMENT_OVERLAP = 65536;

// A low-level hint, not instrument recognition. Every estimate is retained:
// model bleed can produce a strong signal for an instrument that is not present.
export function lowOutput(channels, original) {
  function rms(input) {
    let sum = 0, count = 0;
    for (const channel of input) {
      const stride = Math.max(1, Math.floor(channel.length / 200000));
      for (let i = 0; i < channel.length; i += stride) { const v = channel[i]; if (Number.isFinite(v)) { sum += v * v; count++; } }
    }
    return count ? Math.sqrt(sum / count) : 0;
  }
  const value = rms(channels), reference = rms(original);
  return value < Math.max(0.00001, reference * 0.001);
}
