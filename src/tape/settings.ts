import { NOTES, SCALE, unit, type Control, type Group } from '../panel';
import { COMMON, type Common } from '../settings';
import { TAPE_SOUND } from './events';

export interface Settings extends Common {
  age: number;
  wow: number;
  space: number;
  /** Where the keys play. */
  octave: number;
}

export const STORE = 'contact-tape';
const { age, wow, space } = TAPE_SOUND;
export const DEFAULTS: Settings = { ...COMMON, age, wow, space, octave: 3 };

export const GROUPS: Group<Settings>[] = [
  ['Sound', [
    unit('age', 'Age', 'How worn the tape is: hiss, softer highs, and warmth'),
    unit('wow', 'Wow', 'How unsteadily the tapes run'),
    unit('space', 'Space', 'The size of the room'),
    unit('volume', 'Volume'),
  ]],
  ['Beat', [
    { kind: 'range', id: 'bpm', label: 'Tempo', min: 40, max: 160, step: 1, show: (v) => `${v} bpm` },
  ]],
  ['Notes', [
    ...(NOTES as Control<Settings>[]),
    { kind: 'range', id: 'octave', label: 'Keys octave', min: 2, max: 5, step: 1, show: String },
    ...(SCALE as Control<Settings>[]),
  ]],
];
