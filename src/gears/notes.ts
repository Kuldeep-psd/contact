import { Chord, Note } from 'tonal';
import type { Tuning } from '../tuning';
import { EXTRAS, HOME } from './extras';
import { SOUNDS, type Kind, type Kit } from './events';
import { BAR } from './train';

const sound = (name: (typeof SOUNDS)[number]) => SOUNDS.indexOf(name);
/** What a chord is built of above its root, each as the semitones wanted, best first: a third, a fifth, a seventh, a ninth, and an eleventh if there is no ninth. */
const WANT = [[3, 4, 5, 2], [7, 6, 8], [10, 11, 9], [14, 13], [17]];
/** What Perc can be. */
export const PERC = ['Clap', 'Rim', 'Shaker', 'Bell', 'High bell'];
/** How a hat can ring: as long as the gap after it, always shut, always open, or struck four times over. */
export const HATS = ['Auto', 'Closed', 'Open', 'Roll'];
/** Seconds a hat set to a way rings, and between the strikes of its roll, which fill the time to the next tooth but are never slower than thirty-seconds. `gap` is the beats to its next tooth, `beat` the seconds in one. */
export function rung(way: number, gap: number, teeth: number, beat: number): { length: number; roll?: number } {
  if (way === 0) return { length: gap * beat };
  if (way === 2) return { length: 0.93 };
  return way === 3 ? { length: 0, roll: Math.min(BAR / teeth / 4, 1 / 8) * beat } : { length: 0 };
}
/** The notes the keyboard's columns play, left to right: an octave of the scale, and the key note above it. */
export const columns = (tuning: Tuning) => tuning.size + 1;

/**
 * The chord on a step of the scale, as lo-fi players voice it: the root, then a third, a seventh and a ninth where the scale has
 * them, and the fifth only when there is no ninth, with an eleventh in its place. Where a scale has no third, the chord is suspended.
 * `most` is how many notes it may have.
 */
export function chord(tuning: Tuning, step: number, most = 6) {
  const root = tuning.note(step).pitch;
  const near = Math.round(root);
  const has = new Set(Array.from({ length: tuning.size }, (_, i) => Math.round(tuning.note(i).pitch) % 12));
  const found = WANT.slice(0, most - 1).map((want) => want.find((s) => has.has((near + s) % 12)));
  if (found[3] !== undefined) found[1] = found[4] = undefined;
  return [root, ...found.filter((s) => s !== undefined).map((s) => tuning.tune(near + s))];
}

/** The most notes a chord has in a kit, where that is not all of them: Crunchy's stop at the seventh, and Dark's strings at the fifth. */
export const VOICED: Partial<Record<Kit, number>> = { crunchy: 4, dark: 3 };

/** Its name, for the header. */
export const named = (pitches: number[]) => Chord.detect(pitches.map((p) => Note.pitchClass(Note.fromMidi(Math.round(p)))))[0] ?? '';

/** The steps a gear of a kind can be set to, lowest first: for the 808 an octave either side of the root, for the keys a chord on each step of the scale, for Perc and Extra which it is, and for a hat how it rings. */
export function steps(kind: Kind, bass: Tuning, keys: Tuning): [number, number] {
  if (kind === 'bass') return [-bass.size, bass.size];
  if (kind === 'keys') return [0, keys.size - 1];
  if (kind === 'extra') return [0, EXTRAS.length - 1];
  return kind === 'perc' ? [0, PERC.length - 1] : kind === 'hat' ? [0, HATS.length - 1] : [0, 0];
}

/** The most options a gear has, side by side in one row. */
const ROW = 7;
/** Of the hat, Perc and Extra, the ones to choose from. The rest are for beats saved with them. */
const OFFERED: Partial<Record<Kind, number[]>> = { hat: [1, 2, 3], perc: [0, 1, 2, 3], extra: [0, 1, 2, 3, 5, 7, 8] };
/** The notes and chords to choose from in a scale with more than fit, in semitones over home, home first: whichever steps are nearest. */
const AIMS = { bass: [0, -12, -5, -2, 3.5, 5, 7], keys: [0, 2, 3.5, 5, 7, 8.5, 10.5] };
/** The steps to choose from for a gear of a kind, lowest first, seven at most. */
export function offered(kind: Kind, bass: Tuning, keys: Tuning): number[] {
  if (OFFERED[kind]) return OFFERED[kind];
  const [low, high] = steps(kind, bass, keys);
  const all = Array.from({ length: high - low + 1 }, (_, i) => low + i);
  if (all.length <= ROW || (kind !== 'bass' && kind !== 'keys')) return all;
  const pitch = (step: number) => sounds(kind, step, bass, keys)[0].pitch;
  const home = pitch(0);
  const found: number[] = [];
  for (const aim of AIMS[kind]) {
    const off = (step: number) => Math.abs(pitch(step) - home - aim);
    found.push(all.filter((s) => !found.includes(s)).reduce((a, s) => (off(s) < off(a) ? s : a)));
  }
  return found.sort((a, b) => a - b);
}
/** The step a new gear of a kind starts on: a hat shut. */
export const first = (kind: Kind) => (kind === 'hat' ? 1 : 0);

/**
 * What a gear plays at its step. Each is a sound and a pitch. Heavy's keys are bells, which play a chord's root alone, an octave up.
 */
export function sounds(kind: Kind, step: number, bass: Tuning, keys: Tuning, kit: Kit = 'classic'): { sound: number; pitch: number; bit?: number }[] {
  const [low, high] = steps(kind, bass, keys);
  const at = Math.max(low, Math.min(high, Math.round(step)));
  switch (kind) {
    case 'bass':
      return [{ sound: sound('bass'), pitch: bass.note(bass.size + at).pitch }];
    case 'keys':
      if (kit === 'heavy') return [{ sound: sound('keys'), pitch: keys.note(at + keys.size).pitch }];
      return chord(keys, at, VOICED[kit]).map((pitch) => ({ sound: sound('keys'), pitch }));
    case 'extra': {
      // The tuned ones go to the key note the nearest way.
      const home = HOME[EXTRAS[at]];
      return [{ sound: sound('extra'), pitch: home === undefined ? 0 : ((keys.note(0).pitch - home + 6) % 12) - 6, bit: at }];
    }
    case 'perc':
      if (at > 2) {
        // Cowbells, on the key note from F#4 up to F5, and two steps of the scale over it.
        const home = keys.note(0).pitch;
        return [{ sound: sound('bell'), pitch: home + 12 * Math.ceil((65.5 - home) / 12) + (at === 4 ? keys.note(2).pitch - home : 0) }];
      }
      return [{ sound: sound(['clap', 'rim', 'shaker'][at] as 'clap'), pitch: 0 }];
    default:
      return [{ sound: sound(kind), pitch: 0 }];
  }
}

/** What a gear is called, and its note or chord if notes are to be shown. */
export function title(kind: Kind, step: number, bass: Tuning, keys: Tuning, notes: boolean, kit: Kit = 'classic') {
  const what = sounds(kind, step, bass, keys, kit);
  switch (kind) {
    case 'bass':
      return notes ? `808 ${bass.describe(what[0].pitch).name}` : '808';
    case 'keys':
      return notes ? `Keys ${what[1] ? named(what.map((w) => w.pitch)) : keys.describe(what[0].pitch).name}` : 'Keys';
    default:
      return kind[0].toUpperCase() + kind.slice(1);
  }
}

/** How the 808's notes feel, from the first above home to an octave up, and from the first below to an octave down. */
const UP = ['Nudge', 'Hop', 'Lift', 'Rise', 'Skip', 'Climb', 'Jump', 'Reach', 'Glide', 'Fly', 'Soar', 'Sky'];
const DOWN = ['Dip', 'Lean', 'Slide', 'Sink', 'Slump', 'Drop', 'Dive', 'Dig', 'Plunge', 'Deep', 'Murky', 'Floor'];
/** How chords feel, by what they are made of. */
const MOODS = {
  minor: ['Moody', 'Smoky', 'Velvet', 'Misty', 'Blue', 'Dusky', 'Rainy', 'Hazy', 'Lonely', 'Sleepy', 'Foggy', 'Secret'],
  major: ['Sunny', 'Dreamy', 'Golden', 'Warm', 'Breezy', 'Rosy', 'Happy', 'Sweet', 'Bright', 'Honey', 'Comfy', 'Mellow'],
  soul: ['Soulful', 'Funky', 'Sassy', 'Juicy', 'Spicy', 'Bold', 'Cheeky', 'Slinky', 'Salty', 'Zesty', 'Groovy', 'Jazzy'],
  tense: ['Spooky', 'Tense', 'Creepy', 'Shady', 'Weird', 'Eerie', 'Uneasy', 'Sneaky', 'Wonky', 'Shaky', 'Twisty', 'Prickly'],
  open: ['Floaty', 'Airy', 'Spacey', 'Drifty', 'Cosmic', 'Wide', 'Icy', 'Glassy', 'Swirly', 'Calm', 'Clear', 'Faint'],
};
function family(tuning: Tuning, step: number): keyof typeof MOODS {
  const [root, ...rest] = chord(tuning, step).map(Math.round);
  const has = (s: number) => rest.includes(root + s);
  if (has(4)) return has(10) ? 'soul' : 'major';
  if (!has(3)) return 'open';
  return has(6) ? 'tense' : 'minor';
}
/** What an 808 or a chord at a step is called without its notes: a word for how it feels. No two steps of a scale share one. */
export function feeling(kind: 'bass' | 'keys', step: number, tuning: Tuning) {
  if (kind === 'bass') return step ? (step > 0 ? UP : DOWN)[Math.ceil((Math.abs(step) * 12) / tuning.size) - 1] : 'Home';
  const mine = family(tuning, step);
  return MOODS[mine][Array.from({ length: step }, (_, i) => family(tuning, i)).filter((f) => f === mine).length];
}
