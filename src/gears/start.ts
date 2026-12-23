import type { Kind } from './events';

/**
 * What turns when Gears is first opened, in its order in the gearbox: a boom bap beat. The kick on one, late on two and on
 * the and of three; the snare on two and four; hats on the eighths; the 808 under the kick, on the root; a chord on one and on three.
 * `teeth` are those left on the gear.
 */
export const START: { kind: Kind; size: number; teeth: number[] }[] = [
  { kind: 'kick', size: 16, teeth: [0, 7, 10] },
  { kind: 'snare', size: 4, teeth: [1, 3] },
  { kind: 'hat', size: 8, teeth: [0, 1, 2, 3, 4, 5, 6, 7] },
  { kind: 'bass', size: 16, teeth: [0, 7, 10] },
  { kind: 'keys', size: 2, teeth: [0, 1] },
];

/** Every tooth of `of` that is not in `teeth`, as bits. */
export const snapped = (teeth: number[], of: number) => ((1 << of) - 1) & ~teeth.reduce((m, k) => m | (1 << k), 0);
