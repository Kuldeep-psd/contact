import type { Kind } from './events';

/**
 * What turns when Gears is first opened: a boom bap beat. The kick on one, late on two and on the and of three; the snare
 * on two and four; hats on the eighths with two swung sixteenths; the 808 under the kick; a chord on one and pushed on two.
 * Where each stands is a share of the stage, which tunes the drums and gives the 808 and the keys their notes.
 */
export const START: { kind: Kind; ring: number; teeth: number[]; wide: [number, number]; tall: [number, number] }[] = [
  { kind: 'kick', ring: 0, teeth: [0, 7, 10], wide: [0.36, 0.33], tall: [0.3, 0.43] },
  { kind: 'snare', ring: 4, teeth: [1, 3], wide: [0.55, 0.55], tall: [0.72, 0.43] },
  { kind: 'hat', ring: 0, teeth: [0, 2, 4, 6, 7, 8, 10, 12, 14, 15], wide: [0.74, 0.33], tall: [0.72, 0.2] },
  { kind: 'bass', ring: 0, teeth: [0, 7, 10], wide: [0.1, 0.62], tall: [0.3, 0.66] },
  { kind: 'keys', ring: 2, teeth: [0, 3], wide: [0.17, 0.27], tall: [0.27, 0.2] },
];

/** Every tooth of a ring that is not in `teeth`, as bits. */
export const snapped = (teeth: number[], of: number) => ((1 << of) - 1) & ~teeth.reduce((m, k) => m | (1 << k), 0);
