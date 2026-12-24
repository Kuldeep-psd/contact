import { choices, type Control, type Group, NOTES, SCALE, unit } from '../panel';
import { COMMON, type Common } from '../settings';
import { BEADS_SOUND, type MATERIALS } from './events';

export interface Settings extends Common {
  /** Whether a tap leaves a stream, or drops one bead. */
  streamOn: boolean;
  material: (typeof MATERIALS)[number];
  octave: number;
  names: 'all' | 'none';
  /** What landings keep time with. */
  grid: 'sixteenths' | 'triplets' | 'free';
  tone: number;
  ring: number;
  space: number;
}

export const STORE = 'contact-beads';
const { bend: _, ...sound } = BEADS_SOUND;
export const DEFAULTS: Settings = { ...COMMON, ...sound, streamOn: true, material: 'glass', octave: 3, names: 'none', grid: 'sixteenths' };

export const GROUPS: Group<Settings>[] = [
  ['Sound', [
    unit('tone', 'Tone', 'Dark and round, or bright'),
    unit('ring', 'Ring', 'How long each bead rings'),
    unit('space', 'Space', 'The size of the room'),
    unit('volume', 'Volume'),
  ]],
  ['Beat', [
    { kind: 'range', id: 'bpm', label: 'Tempo', min: 40, max: 160, step: 1, show: (v) => `${v} bpm` },
    choices('grid', 'Landings', [['sixteenths', 'On sixteenths'], ['triplets', 'On triplets'], ['free', 'As they fall']]),
  ]],
  ['Notes', [
    ...(NOTES as Control<Settings>[]),
    { kind: 'range', id: 'octave', label: 'Octave', min: 2, max: 5, step: 1, show: String },
    ...(SCALE as Control<Settings>[]),
    choices('names', 'Note names', [['all', 'Shown'], ['none', 'None']]),
  ]],
];
