import { choices, type Control, type Group, NOTES, SCALE, unit } from '../panel';
import { COMMON, type Common } from '../settings';
import { GEARS_SOUND, type Kind, type Kit } from './events';

export interface Settings extends Common {
  /** Whether the tickers are in, so that the teeth sound. The gears turn either way: it is called this in saved files, from when they did not. */
  turning: boolean;
  /** What the keys play: the kind of gear last touched or chosen. */
  kind: Kind;
  /** Which set of sounds the gears play. */
  kit: Kit;
  names: 'all' | 'none';
  /** How late every second sixteenth comes, as a share of the eighth it is in. */
  swing: number;
  tone: number;
  space: number;
}

export const STORE = 'contact-gears';
const { bend: _, ...sound } = GEARS_SOUND;
export const DEFAULTS: Settings = { ...COMMON, ...sound, turning: true, kind: 'kick', kit: 'classic', names: 'none', swing: 0.56 };

export const GROUPS: Group<Settings>[] = [
  ['Sound', [
    unit('tone', 'Tone', 'Dusty and warm, or crisp'),
    unit('space', 'Space', 'The size of the room'),
    unit('volume', 'Volume'),
  ]],
  ['Beat', [
    { kind: 'range', id: 'bpm', label: 'Tempo', min: 40, max: 160, step: 1, show: (v) => `${v} bpm` },
    { kind: 'range', id: 'swing', label: 'Swing', min: 0.5, max: 0.66, step: 0.01, show: (v) => `${Math.round(v * 100)}%`, hint: 'How late every second sixteenth comes. 50% is straight.' },
  ]],
  ['Notes', [
    ...(NOTES as Control<Settings>[]),
    ...(SCALE as Control<Settings>[]),
    choices('names', 'Note names', [['all', 'Shown'], ['none', 'None']]),
  ]],
];
