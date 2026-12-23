import { narrow } from '../device';
import type { Layout, Stroke, Zone } from './wires';

/** The size things are drawn at: the wide stage's, or the phone's. */
export const U = narrow ? 0.4 : 1;
/** Stage units of wire that sound the key note, at the octave chosen. Half as long is an octave higher. */
export const ROOT = narrow ? 420 : 1100;
/** A chord's root is never shorter than this, so that its octave still reaches past the felt. */
export const LEAST = 300 * U;
/** How far along a chord the felt lies. */
export const FELT = (narrow ? 110 : 116) * U;

/** The fan of chords: four sockets on a felt arc in the lower left, each a brass plate. */
export const LAYOUT: Layout = narrow
  ? { centre: { x: 34, y: 524 }, felt: [80, 124], arc: [-34, -92], sockets: [-42, -56, -70, -84], start: 78, splay: [3.4, 7], near: 22, peg: 14 }
  : { centre: { x: 290, y: 990 }, felt: [230, 350], arc: [-5, -92], sockets: [-14, -37, -60, -83], start: 232, splay: [8, 17], near: 40, peg: 30 };

/** The loop pedal, the pace dial left of it, and the dock that holds the magnets, lower right. Centres and sizes. */
export const PEDAL = narrow ? { x: 200, y: 568, w: 96, h: 70 } : { x: 1640, y: 896, w: 156, h: 116 };
export const DIAL = narrow ? { x: 92, y: 574, r: 24 } : { x: 1470, y: 906, r: 40 };
export const DOCK = narrow ? { x: 318, y: 568, w: 84, h: 64 } : { x: 1812, y: 896, w: 136, h: 104 };
/** The row of kept parts, from its right end leftwards. */
export const ROW = narrow ? { x: 376, y: 512 } : { x: 1886, y: 766 };

/** The chords strung to begin with, as semitones above the key note: the key, its third, its fourth and its seventh. */
export const START_CHORDS = [0, 3, 5, 10];

/** The riff that is playing when it opens: two bars of eighths. Chord, zone, and an accent where a press began. */
const RIFF: [number, Zone, boolean][] = [
  [0, 'chord', true], [0, 'chug', false], [0, 'chug', false], [0, 'chug', false], [1, 'chord', false], [0, 'chug', false], [2, 'chord', true], [0, 'chug', false],
  [0, 'chord', false], [0, 'chug', false], [0, 'chug', false], [0, 'chug', false], [3, 'chord', false], [3, 'chord', false], [2, 'chord', true],
];
export const START_LOOP: Stroke[] = RIFF.map(([socket, zone, accent], k) => ({
  beat: k / 2, socket, zone, accent, scratch: false, down: k % 2 === 0, per: 2, s: zone === 'chug' ? 0.05 : 0.3,
}));
/** A magnet on the key note's root, halfway along: its octave, a quiet drone. */
export const START_MAGNET = { socket: 0, wire: 0, at: 0.5 };
