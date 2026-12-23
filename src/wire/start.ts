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
/** Magnets on those to begin with: which wire, and where along it. A drone on the octave, under the strums. */
export const START_MAGNETS = [[2, 0.93]];
/**
 * Strums kept to begin with: the two wires each goes across, from the first, how far along them, its pace (a place in
 * RATES) and how it strikes (a place in KINDS). The low pair palm-muted in eighths, and the high pair rung once a beat.
 */
export const START_STRUMS: [number, number, number, number, number][] = [[0, 1, 0.6, 1, 1], [2, 3, 0.72, 0, 0]];
