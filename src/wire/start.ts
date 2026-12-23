import { narrow } from '../device';

/** Stage units of wire that sound the key note, at the octave chosen. Half as long is an octave higher. */
export const ROOT = narrow ? 560 : 1600;
/** Shorter than this, a wire is not one. */
export const LEAST = narrow ? 52 : 84;
/**
 * The wires there are to begin with, fanned out from the lower left: where the post at the start is, which way the wire
 * runs in degrees, and semitones above the key note. Key note, fifth, octave and the fifth above.
 */
export const START = narrow
  ? [[58, 600, -74, 0], [86, 616, -54, 7], [114, 630, -35, 12], [140, 642, -16, 19]]
  : [[200, 870, -13, 0], [244, 838, -25, 7], [286, 808, -38, 12], [326, 782, -52, 19]];
/** Magnets on those to begin with: which wire, and where along it. A drone on the key note, and the fifth's octave over it. */
export const START_MAGNETS = [[0, 0.93], [1, 0.5]];
