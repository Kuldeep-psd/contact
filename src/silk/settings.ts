import { narrow } from '../device';
import { choices, NOTES, SCALE, unit, type Group } from '../panel';
import { COMMON, type Common } from '../settings';
import { SILK_SOUND } from './events';

export interface Settings extends Common {
  octave: number;
  tone: number;
  swell: number;
  space: number;
  /** A fold you let go of stays, and goes on sounding. */
  pinOn: boolean;
  /** A breeze crosses the cloth, and pinned chords swell as it passes. */
  breezeOn: boolean;
  /** How far they sink between one crossing and the next. */
  breeze: number;
  /** Bars it takes to cross. */
  bars: number;
  names: 'all' | 'none';
}

const { tone, swell, space } = SILK_SOUND;
export const DEFAULTS: Settings = { ...COMMON, octave: narrow ? 3 : 2, tone, swell, space, pinOn: true, breezeOn: true, breeze: 0.75, bars: 4, names: 'none' };
export const STORE = 'contact-silk';

export const GROUPS: Group<Settings>[] = [
  ['Sound', [
    unit('tone', 'Tone', 'Dark to bright'),
    unit('swell', 'Swell', 'How slowly chords rise and fade'),
    unit('space', 'Space', 'How big the room is'),
    unit('volume', 'Volume'),
  ]],
  ['Breeze', [
    unit('breeze', 'Sway', 'Low: pinned chords hold steady. High: they take turns'),
    { kind: 'range', id: 'bars', label: 'Crosses in', min: 1, max: 8, step: 1, show: (v) => (v === 1 ? '1 bar' : `${v} bars`) },
    { kind: 'range', id: 'bpm', label: 'Tempo', min: 40, max: 160, step: 1, show: (v) => `${v} bpm` },
  ]],
  ['Notes', [
    ...NOTES,
    { kind: 'range', id: 'octave', label: 'Lowest octave', min: 1, max: 5, step: 1, show: String },
    ...SCALE,
    choices('names', 'Chord names', [['all', 'Shown'], ['none', 'None']]),
  ]],
];
