import { narrow } from '../device';
import { choices, NOTES, SCALE, unit, type Group } from '../panel';
import { COMMON, type Common } from '../settings';

export interface Settings extends Common {
  octave: number;
  /** Tufts from left to right, rows going away, and scale steps from one row to the next ('0' is an octave). */
  across: number;
  rows: number;
  climb: string;
  /** How many blades are drawn. Pitch is continuous whatever this is. */
  blades: number;
  /** 0: pitch slides evenly between tufts. 1: it jumps from one to the next. */
  snap: number;
  /** What dragging a held note does. Once called `slide`, with the other default, so what was saved then is left behind. */
  drag: 'strum' | 'glide';
  tone: number;
  motion: number;
  space: number;
  length: number;
  wind: number;
  windOn: boolean;
  /** Moving over the grass plays it. */
  hoverOn: boolean;
  /** Dragging leaves a trail that keeps playing. */
  trailOn: boolean;
  /** Once called `names`, and on by default, so what was saved then is left behind. */
  noteNames: 'key' | 'all' | 'none';
}

export const DEFAULTS: Settings = {
  ...COMMON, octave: 2, across: narrow ? 5 : 12, rows: narrow ? 8 : 6, climb: '2', blades: narrow ? 4000 : 9000, snap: 0.5, drag: 'strum',
  tone: 0.42, motion: 0.5, space: 0.5, length: 0.5, wind: 0.6, windOn: true, hoverOn: true, trailOn: true, noteNames: 'none',
};

/** From before there were other programs. Renaming it would lose what people have saved. */
export const STORE = 'grass-synth-field';

export const GROUPS: Group<Settings>[] = [
  ['Sound', [
    unit('tone', 'Tone', 'Dark to bright'),
    unit('motion', 'Motion', 'How much held notes keep changing'),
    unit('length', 'Tail', 'How long notes last after you let go'),
    unit('space', 'Space', 'Echo and reverb'),
    unit('volume', 'Volume'),
  ]],
  ['Field', [
    { kind: 'range', id: 'across', label: 'Notes across', min: 4, max: 20, step: 1, show: String },
    { kind: 'range', id: 'rows', label: 'Rows going away', min: 2, max: 10, step: 1, show: String },
    choices('climb', 'Each row climbs', [['1', '1 note'], ['2', '2 notes'], ['3', '3 notes'], ['4', '4 notes'], ['0', 'An octave']]),
    unit('snap', 'Snap to notes', 'Low: pitch slides freely between clumps. High: it jumps from note to note'),
    choices('drag', 'Drag without Trail', [['strum', 'Plays each clump'], ['glide', 'Bends it']]),
    { kind: 'range', id: 'blades', label: 'Blades', min: 2000, max: 20000, step: 500, show: (v) => v.toLocaleString() },
  ]],
  ['Wind', [
    unit('wind', 'Strength', 'How often gusts play the field'),
    { kind: 'range', id: 'bpm', label: 'Tempo', min: 40, max: 160, step: 1, show: (v) => `${v} bpm` },
  ]],
  ['Notes', [
    ...NOTES,
    { kind: 'range', id: 'octave', label: 'Lowest octave', min: 1, max: 5, step: 1, show: String },
    ...SCALE,
    choices('noteNames', 'Note names', [['key', 'Key note only'], ['all', 'All'], ['none', 'None']]),
  ]],
];
