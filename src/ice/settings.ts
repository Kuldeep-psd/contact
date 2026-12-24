import { narrow } from '../device';
import { choices, NOTES, SCALE, unit, type Group } from '../panel';
import { COMMON, type Common } from '../settings';
import { ICE_SOUND, SHEETS } from './events';

export interface Settings extends Common {
  octave: number;
  sheets: number;
  tone: number;
  ring: number;
  strike: number;
  space: number;
  /** How loudly the other sheets reply when a wave reaches them. */
  answer: number;
  /** What you play on a sheet stays and comes round. */
  keepOn: boolean;
  names: 'key' | 'all' | 'none';
}

const { tone, ring, strike, space } = ICE_SOUND;
export const DEFAULTS: Settings = { ...COMMON, octave: narrow ? 3 : 2, sheets: narrow ? 9 : SHEETS, tone, ring, strike, space, answer: 0.5, keepOn: true, names: 'none' };
export const STORE = 'contact-ice';

export const GROUPS: Group<Settings>[] = [
  ['Sound', [
    unit('tone', 'Tone', 'Dark to bright'),
    unit('strike', 'Strike', 'Low: a tap swells. High: it knocks'),
    unit('ring', 'Ring', 'How long the ice rings'),
    unit('space', 'Space', 'How big the room is'),
    unit('volume', 'Volume'),
  ]],
  ['Waves', [
    unit('answer', 'Answer', 'How loudly the other sheets reply to a wave'),
    { kind: 'range', id: 'bpm', label: 'Tempo', min: 40, max: 160, step: 1, show: (v) => `${v} bpm` },
  ]],
  ['Ice', [
    { kind: 'range', id: 'sheets', label: 'Sheets', min: 5, max: SHEETS, step: 1, show: String },
  ]],
  ['Notes', [
    ...NOTES,
    { kind: 'range', id: 'octave', label: 'Lowest octave', min: 1, max: 5, step: 1, show: String },
    ...SCALE,
    choices('names', 'Note names', [['key', 'Key note only'], ['all', 'All'], ['none', 'None']]),
  ]],
];
