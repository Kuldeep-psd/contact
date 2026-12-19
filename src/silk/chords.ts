import { Chord, Note } from 'tonal';
import type { Tuning } from '../tuning';

/** Voicings from the bottom of the cloth to the top. */
export const VOICINGS = 5;

/** Chords across the cloth: every note of the scale once, and on a wide screen at least up to eight. */
export const bands = (size: number, narrow: boolean) => (narrow ? size : Math.max(size, 8));

/** The chord on a note of the scale. Stacked out of the scale itself, so whatever is pinned goes together. */
export function chord(tuning: Tuning, band: number, voicing: number) {
  const { size } = tuning;
  // Every other note makes thirds in a seven-note scale, and open fourths in a pentatonic one.
  const step = Math.max(2, Math.round(size * 0.29));
  const tone = (k: number, octave: number) => tuning.note(band + step * k + size * octave);
  const ladder = (j: number) => tone(j % 3, Math.floor(j / 3));
  // Widely spaced, as a choir would sing it. The fourth of the stack comes last, as a colour.
  const notes = [ladder(voicing), ladder(voicing + 2), ladder(voicing + 4), ladder(voicing + 6), tone(3, 1 + Math.floor(voicing / 3))];
  const root = tone(0, 0);
  const stack = [0, 1, 2].map((k) => Note.pitchClass(tone(k, 0).name));
  const found = Chord.detect(stack).sort((a, b) => a.length - b.length)[0];
  return { pitches: notes.map((n) => n.pitch), name: (found ?? root.name).replace(/M$/, '').replace(/M(?=\/)/, ''), tonic: root.tonic };
}
