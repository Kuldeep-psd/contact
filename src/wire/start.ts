import { narrow } from '../device';

/** Stage units of wire that sound the key note, at the octave chosen. Half as long is an octave higher. */
export const ROOT = narrow ? 560 : 1600;
/** Shorter than this, a wire is not one. */
export const LEAST = narrow ? 52 : 84;
/** The five lines of a star in the middle of a phone, all of one note, turned so many degrees. */
const star = (semitones: number, turn: number) => Array.from({ length: 5 }, (_, k) => {
  const r = (ROOT * 2 ** (-semitones / 12)) / (2 * Math.sin((72 * Math.PI) / 180));
  const at = turn - 90 + 144 * k;
  return [195 + r * Math.cos((at * Math.PI) / 180), 359 + r * Math.sin((at * Math.PI) / 180), at + 162, semitones];
});
/**
 * The wires there are to begin with: where the post at the start is, which way the wire runs in degrees, and semitones
 * above the key note. Fanned out from the lower left: key note, fifth, octave and the fifth above. On a phone, where a
 * fan is hard to reach, a star an octave up, for the ghost to play and a thumb to sweep, and one on its fifth inside it.
 */
export const START = narrow
  ? [...star(12, 0), ...star(19, 180)]
  : [[200, 870, -13, 0], [244, 838, -25, 7], [286, 808, -38, 12], [326, 782, -52, 19]];
/** Magnets on those to begin with: which wire, and where along it. A drone on the octave, under the strums. */
export const START_MAGNETS = narrow ? [] : [[2, 0.93]];
/**
 * Strums kept to begin with: the two wires each goes across, from the first, how far along them, its pace (a place in
 * RATES) and how it strikes (a place in KINDS). The low pair palm-muted in eighths, and the high pair rung once a beat.
 */
export const START_STRUMS: [number, number, number, number, number][] = narrow ? [] : [[0, 1, 0.6, 1, 1], [2, 3, 0.72, 0, 0]];
