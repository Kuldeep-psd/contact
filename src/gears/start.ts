import type { Kind } from './events';

/**
 * What turns when Gears is first opened: a boom bap beat. The kick on one, late on two and on the and of three; the snare
 * on two and four; hats on the eighths; the 808 under the kick; a chord on one and on three.
 * `teeth` are those left on the gear. Where each stands is a share of the stage, which tunes the drums and gives the 808 and
 * the keys their notes.
 */
export const START: { kind: Kind; size: number; teeth: number[]; wide: [number, number]; tall: [number, number] }[] = [
  { kind: 'kick', size: 16, teeth: [0, 7, 10], wide: [0.31, 0.52], tall: [0.3, 0.44] },
  { kind: 'snare', size: 4, teeth: [1, 3], wide: [0.53, 0.3], tall: [0.7, 0.2] },
  { kind: 'hat', size: 8, teeth: [0, 1, 2, 3, 4, 5, 6, 7], wide: [0.69, 0.58], tall: [0.28, 0.69] },
  { kind: 'bass', size: 16, teeth: [0, 7, 10], wide: [0.875, 0.42], tall: [0.78, 0.6] },
  { kind: 'keys', size: 2, teeth: [0, 1], wide: [0.12, 0.33], tall: [0.2, 0.18] },
];

/** Every tooth of `of` that is not in `teeth`, as bits. */
export const snapped = (teeth: number[], of: number) => ((1 << of) - 1) & ~teeth.reduce((m, k) => m | (1 << k), 0);
