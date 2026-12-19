import { choices, NOTES, SCALE, unit, type Group } from '../panel';
import { COMMON, type Common } from '../settings';
import { INK_SOUND } from './events';

export interface Settings extends Common {
  octave: number;
  tone: number;
  blend: number;
  space: number;
  /** Whether a press leaves its ink, or is only heard while it lasts. */
  inkOn: boolean;
  /** Clear drops fall on the water by themselves. */
  dripOn: boolean;
  /** Beats between one of them and the next. */
  every: number;
  /** How much the water moves by itself. */
  current: number;
  names: 'all' | 'none';
}

const { tone, blend, space } = INK_SOUND;
export const DEFAULTS: Settings = { ...COMMON, octave: 3, tone, blend, space, inkOn: true, dripOn: true, every: 2, current: 0.35, names: 'none' };
export const STORE = 'contact-ink';

export const GROUPS: Group<Settings>[] = [
  ['Sound', [
    unit('tone', 'Tone', 'Dark to bright'),
    unit('blend', 'Blend', 'How much two inks change each other where they mix'),
    unit('space', 'Space', 'How big the room is'),
    unit('volume', 'Volume'),
  ]],
  ['Water', [
    unit('current', 'Current', 'How much the water moves by itself'),
    { kind: 'range', id: 'every', label: 'Drips every', min: 1, max: 8, step: 1, show: (v) => (v === 1 ? '1 beat' : `${v} beats`) },
    { kind: 'range', id: 'bpm', label: 'Tempo', min: 40, max: 160, step: 1, show: (v) => `${v} bpm` },
  ]],
  ['Notes', [
    ...NOTES,
    { kind: 'range', id: 'octave', label: 'Lowest octave', min: 1, max: 5, step: 1, show: String },
    ...SCALE,
    choices('names', 'Note names', [['all', 'Shown'], ['none', 'None']]),
  ]],
];
