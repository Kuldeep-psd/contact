import { Chord, Note } from 'tonal';
import type { Tuning } from '../tuning';
import { SOUNDS, type Kind } from './events';

const sound = (name: (typeof SOUNDS)[number]) => SOUNDS.indexOf(name);
/** What a chord is built of above its root, each as the semitones wanted, best first: a third, a fifth, a seventh, a ninth, and an eleventh if there is no ninth. */
const WANT = [[3, 4, 5, 2], [7, 6, 8], [10, 11, 9], [14, 13], [17]];
/** How far the drums are tuned, in semitones, from the left of where gears can stand to the right. */
const TUNE = 6;
/** What Perc is, from left to right. */
export const PERC = ['Clap', 'Rim', 'Shaker'];

/** The notes there are to stand on, left to right: an octave of the scale, and the key note above it. */
export const columns = (tuning: Tuning) => tuning.size + 1;
const column = (tuning: Tuning, at: number) => Math.min(columns(tuning) - 1, Math.max(0, Math.floor(at * columns(tuning))));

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

/** What a gear plays where it stands: `at` is 0..1 from the left of where gears can stand to the right. Each is a sound and a pitch. */
export function sounds(kind: Kind, at: number, bass: Tuning, keys: Tuning): { sound: number; pitch: number }[] {
  switch (kind) {
    case 'bass':
      return [{ sound: sound('bass'), pitch: bass.note(column(bass, at)).pitch }];
    case 'keys':
      return chord(keys, column(keys, at)).map((pitch) => ({ sound: sound('keys'), pitch }));
    case 'perc': {
      const third = Math.min(2, Math.floor(at * 3));
      return [{ sound: sound(['clap', 'rim', 'shaker'][third] as 'clap'), pitch: (at * 3 - third - 0.5) * 4 }];
    }
    default:
      return [{ sound: sound(kind), pitch: (at - 0.5) * TUNE }];
  }
}

/** What a gear is called where it stands, and with its notes if they are to be shown. */
export function title(kind: Kind, at: number, bass: Tuning, keys: Tuning, notes: boolean) {
  const what = sounds(kind, at, bass, keys);
  switch (kind) {
    case 'bass':
      return notes ? `808 ${bass.describe(what[0].pitch).name}` : '808';
    case 'keys':
      return notes ? `Keys ${named(what.map((w) => w.pitch))}` : 'Keys';
    case 'perc':
      return PERC[Math.min(2, Math.floor(at * 3))];
    default:
      return kind[0].toUpperCase() + kind.slice(1);
  }
}
