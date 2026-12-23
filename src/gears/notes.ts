import { Chord, Note } from 'tonal';
import type { Tuning } from '../tuning';
import { SOUNDS, type Kind } from './events';

const sound = (name: (typeof SOUNDS)[number]) => SOUNDS.indexOf(name);
/** What a chord is built of above its root, each as the semitones wanted, best first: a third, a fifth, a seventh, a ninth, and an eleventh if there is no ninth. */
const WANT = [[3, 4, 5, 2], [7, 6, 8], [10, 11, 9], [14, 13], [17]];
/** What Perc can be. */
export const PERC = ['Clap', 'Rim', 'Shaker'];
/** The notes the keyboard's columns play, left to right: an octave of the scale, and the key note above it. */
export const columns = (tuning: Tuning) => tuning.size + 1;

/**
 * The chord on a step of the scale, as lo-fi players voice it: the root, then a third, a seventh and a ninth where the scale has
 * them, and the fifth only when there is no ninth, with an eleventh in its place. Where a scale has no third, the chord is suspended.
 */
export function chord(tuning: Tuning, step: number) {
  const root = tuning.note(step).pitch;
  const near = Math.round(root);
  const has = new Set(Array.from({ length: tuning.size }, (_, i) => Math.round(tuning.note(i).pitch) % 12));
  const found = WANT.map((want) => want.find((s) => has.has((near + s) % 12)));
  if (found[3] !== undefined) found[1] = found[4] = undefined;
  return [root, ...found.filter((s) => s !== undefined).map((s) => tuning.tune(near + s))];
}

/** Its name, for the header. */
export const named = (pitches: number[]) => Chord.detect(pitches.map((p) => Note.pitchClass(Note.fromMidi(Math.round(p)))))[0] ?? '';

/** The steps a gear of a kind can be set to, lowest first: for the 808 an octave either side of the root, for the keys a chord on each step of the scale, for Perc which it is. */
export function steps(kind: Kind, bass: Tuning, keys: Tuning): [number, number] {
  if (kind === 'bass') return [-bass.size, bass.size];
  if (kind === 'keys') return [0, keys.size - 1];
  return kind === 'perc' ? [0, PERC.length - 1] : [0, 0];
}

/** What a gear plays at its step. Each is a sound and a pitch. */
export function sounds(kind: Kind, step: number, bass: Tuning, keys: Tuning): { sound: number; pitch: number }[] {
  const [low, high] = steps(kind, bass, keys);
  const at = Math.max(low, Math.min(high, Math.round(step)));
  switch (kind) {
    case 'bass':
      return [{ sound: sound('bass'), pitch: bass.note(bass.size + at).pitch }];
    case 'keys':
      return chord(keys, at).map((pitch) => ({ sound: sound('keys'), pitch }));
    case 'perc':
      return [{ sound: sound(['clap', 'rim', 'shaker'][at] as 'clap'), pitch: 0 }];
    default:
      return [{ sound: sound(kind), pitch: 0 }];
  }
}

/** What a gear is called, and its note or chord if notes are to be shown. */
export function title(kind: Kind, step: number, bass: Tuning, keys: Tuning, notes: boolean) {
  const what = sounds(kind, step, bass, keys);
  switch (kind) {
    case 'bass':
      return notes ? `808 ${bass.describe(what[0].pitch).name}` : '808';
    case 'keys':
      return notes ? `Keys ${named(what.map((w) => w.pitch))}` : 'Keys';
    default:
      return kind[0].toUpperCase() + kind.slice(1);
  }
}

/** How far from the 808's root a note is, by its semitones above or below, in words: "root", "fifth", "low third", "up an octave". */
const INTERVALS = ['root', 'second', 'second', 'third', 'third', 'fourth', 'tritone', 'fifth', 'sixth', 'sixth', 'seventh', 'seventh'];
export function degree(semitones: number) {
  const s = Math.round(semitones);
  if (s === 12 || s === -12) return s > 0 ? 'up an octave' : 'down an octave';
  const word = INTERVALS[((s % 12) + 12) % 12];
  return s < 0 ? `low ${word}` : word;
}
/** A chord's step in the scale as players number it: I, II ... */
export const numeral = (step: number) => ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'][step] ?? String(step + 1);
