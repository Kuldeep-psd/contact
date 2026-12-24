import { choices, type Control, type Group, NOTES, SCALE, unit } from '../panel';
import { COMMON, type Common } from '../settings';
import { type Instrument, WIRE_SOUND, type Kind } from './events';

export interface Settings extends Common {
  octave: number;
  names: 'all' | 'none';
  /** Whether a ghost drifts over the wires, playing them softly. */
  ghostOn: boolean;
  /** Whether moving over the wires plays them, without pressing. */
  hoverOn: boolean;
  /** Whether pressing, strumming and letting go keeps it going. */
  loopsOn: boolean;
  /** What the wires are. */
  instrument: Instrument;
  /** How the hand strikes the wires, and new kept strums do. */
  strum: Kind;
  drive: number;
  tone: number;
  feedback: number;
  space: number;
}

export const STORE = 'contact-wire';
const { bend: _, instrument: __, ...sound } = WIRE_SOUND;
export const DEFAULTS: Settings = { ...COMMON, ...sound, octave: 2, names: 'none', ghostOn: true, hoverOn: true, loopsOn: true, instrument: 'electric', strum: 'ring' };

export const GROUPS: Group<Settings>[] = [
  ['Sound', [
    unit('drive', 'Drive', 'Clean, or pushed until it breaks up'),
    unit('tone', 'Tone', 'Dark and round, or bright'),
    unit('feedback', 'Feedback', 'How much the amp makes ringing wires bloom'),
    unit('space', 'Space', 'The size of the room'),
    unit('volume', 'Volume'),
  ]],
  ['Beat', [
    { kind: 'range', id: 'bpm', label: 'Tempo', min: 40, max: 160, step: 1, show: (v) => `${v} bpm` },
  ]],
  ['Notes', [
    ...(NOTES as Control<Settings>[]),
    { kind: 'range', id: 'octave', label: 'Octave', min: 1, max: 4, step: 1, show: String },
    choices('names', 'Note names', [['all', 'Shown'], ['none', 'None']]),
    ...(SCALE as Control<Settings>[]),
  ]],
];
