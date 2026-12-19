export interface Settings {
  key: string;
  scale: string;
  octave: number;
  /** Tufts from left to right, rows going away, and scale steps from one row to the next ('0' is an octave). */
  across: number;
  rows: number;
  climb: string;
  /** How many blades are drawn. Pitch is continuous whatever this is. */
  blades: number;
  /** 0: pitch slides evenly between tufts. 1: it jumps from one to the next. */
  snap: number;
  temperament: 'equal' | 'just';
  a4: number;
  /** What dragging a held note does. Once called `slide`, with the other default, so what was saved then is left behind. */
  drag: 'strum' | 'glide';
  tone: number;
  motion: number;
  space: number;
  length: number;
  volume: number;
  wind: number;
  windOn: boolean;
  /** Moving over the grass plays it. */
  hoverOn: boolean;
  /** Dragging leaves a trail that keeps playing. */
  trailOn: boolean;
  names: 'key' | 'all' | 'none';
  bpm: number;
}

/** Phones and tablets. */
export const coarse = matchMedia('(pointer: coarse)').matches;
const narrow = innerWidth < 700;

export const DEFAULT_SETTINGS: Settings = {
  key: 'D', scale: 'minor pentatonic', octave: 2, across: narrow ? 5 : 12, rows: narrow ? 8 : 6, climb: '2', blades: narrow ? 4000 : 9000, snap: 0.5,
  temperament: 'equal', a4: 440, drag: 'strum',
  tone: 0.42, motion: 0.5, space: 0.5, length: 0.5, volume: 0.8, wind: 0.6, windOn: true, hoverOn: true, trailOn: true, names: 'none', bpm: 72,
};

/** Phones get fewer voices so the sound never breaks up. */
export const POLYPHONY = coarse ? 10 : 16;

/** Phones also get a longer sound buffer: a few more milliseconds from touch to sound, but a slow moment is not heard as a crackle. */
export const LATENCY: AudioContextLatencyCategory = coarse ? 'balanced' : 'interactive';

const STORE = 'grass-synth-field';

export function loadSettings(): Settings {
  const out: Settings = { ...DEFAULT_SETTINGS };
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? '{}');
    for (const k of Object.keys(out) as (keyof Settings)[]) if (typeof saved[k] === typeof out[k]) Object.assign(out, { [k]: saved[k] });
  } catch {
    // Unreadable or blocked storage: the defaults are fine.
  }
  return out;
}

export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(STORE, JSON.stringify(s));
  } catch {
    // Private windows may refuse storage; playing still works.
  }
}
