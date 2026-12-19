/** Band-limited wavetable: FRAMES timbres, each stored at MIPS bandwidths so high notes never alias. */
export const SIZE = 4096;
export const FRAMES = 6;
const MIPS = 11;
const STRIDE = SIZE + 1;
const MAX_HARMONICS = 1024;

const peak = (h: number, centre: number, width: number) => Math.exp(-(((h - centre) / width) ** 2));

/** Harmonic amplitudes, ordered from a soft hum to a split, buzzing reed. */
const SPECTRA: ((h: number) => number)[] = [
  (h) => (h === 1 ? 1 : h === 2 ? 0.2 : h === 3 ? 0.1 : h === 5 ? 0.025 : 0),
  (h) => (h % 2 ? 1 : 0.1) / h ** 1.35,
  (h) => (h % 2 ? 1 : 0.45) * (0.5 / h ** 1.1 + 0.2 * peak(h, 4, 1.6)),
  (h) => 1 / h ** 1.12,
  (h) => (1.7 * Math.abs(Math.sin(Math.PI * h * 0.19))) / h,
  (h) => 0.55 / h ** 0.95 + 0.13 * peak(h, 7, 2) + 0.07 * peak(h, 15, 3),
];

export class Wavetable {
  readonly data = new Float32Array(FRAMES * MIPS * STRIDE);

  constructor() {
    const sine = new Float64Array(SIZE);
    for (let i = 0; i < SIZE; i++) sine[i] = Math.sin((2 * Math.PI * i) / SIZE);
    for (let f = 0; f < FRAMES; f++) {
      let energy = 0;
      for (let h = 1; h <= 64; h++) energy += SPECTRA[f](h) ** 2;
      const norm = 0.42 / Math.sqrt(energy / 2);
      for (let m = 0; m < MIPS; m++) {
        const at = (f * MIPS + m) * STRIDE;
        for (let h = 1; h <= MAX_HARMONICS >> m; h++) {
          const a = SPECTRA[f](h) * norm;
          if (a < 1e-6) continue;
          for (let i = 0; i < SIZE; i++) this.data[at + i] += a * sine[(h * i) & (SIZE - 1)];
        }
        this.data[at + SIZE] = this.data[at];
      }
    }
  }

  /** Offset of a frame's table at a bandwidth step. */
  offset(frame: number, mip: number) {
    return (frame * MIPS + Math.min(mip, MIPS - 1)) * STRIDE;
  }

  /** Bandwidth step for a frequency; the fraction crossfades steps so glides stay smooth. */
  static lod(freq: number, sampleRate: number) {
    return Math.max(0, Math.log2((MAX_HARMONICS * freq) / (sampleRate * 0.48)));
  }
}
