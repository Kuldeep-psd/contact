import type { Made } from './samples';

/** What there is when it is first opened: four bars of keys, two of drums, and three of voices, which go round against them. */
export const START: { slot: number; sample: Made; beats: number }[] = [
  { slot: 0, sample: 'keys', beats: 16 },
  { slot: 1, sample: 'drums', beats: 8 },
  { slot: 2, sample: 'ooh', beats: 12 },
];
/** What a new loop has on it until another sample is chosen: under that beat, a bass line is what it wants. */
export const FIRST: Made = 'bass';
