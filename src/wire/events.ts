/** Wires there can be, each a string of its own. */
export const WIRES = 12;
/** Strings: one for each wire, then a few for keys that play notes no wire has. */
export const STRINGS = WIRES + 6;
/** Beats between one pulse of a magnet and the next. 0 holds. A tap on a magnet goes round these. */
export const PULSES = [0, 1, 0.5, 0.25] as const;
/** How a hand strikes the wires: open and ringing, palm-muted, dead, or with a glass slide that glides up into the note. */
export const KINDS = ['ring', 'chug', 'scratch', 'slide'] as const;
export type Kind = (typeof KINDS)[number];
/** What the wires are: an electric guitar's, through an amp; an acoustic guitar's, in its wooden body; a harp's; a sitar's, buzzing on its bridge. */
export const INSTRUMENTS = ['electric', 'acoustic', 'harp', 'sitar'] as const;
export type Instrument = (typeof INSTRUMENTS)[number];

export interface WireParams {
  /** How hard the amp is pushed: clean to fuzz. */
  drive: number;
  /** Dark to bright. */
  tone: number;
  /** How much the amp's sound feeds back into wires that ring. */
  feedback: number;
  space: number;
  volume: number;
  /** Semitones, applied to everything. */
  bend: number;
  /** A place in INSTRUMENTS. */
  instrument: number;
}

export const WIRE_SOUND: WireParams = { drive: 0.4, tone: 0.5, feedback: 0.35, space: 0.6, volume: 0.8, bend: 0, instrument: 0 };

/** Amounts and places run 0..1. `string` is a place among the STRINGS. */
export type WireEvent =
  /** Tunes a string, or with pitch 0 lets it go quiet for good. `x` is where it lies, from left to right. */
  | { type: 'tune'; string: number; pitch: number; x: number }
  /**
   * Plucks it, at `time` on the audio clock, or at once if that has passed. `at` is where along it, which is its colour.
   * A key that has no wire gives `pitch` too. `kind` is a place in KINDS: how it is struck.
   */
  | { type: 'pluck'; id: number; string: number; time: number; force: number; at: number; pitch?: number; source?: number; kind?: number }
  /** How far a hand pushing it sideways has raised its pitch, in semitones. */
  | { type: 'push'; string: number; semitones: number }
  /** A magnet on it sings harmonic `harmonic`, or with 0 it is taken off. Pulsed, it only sings in the pulses it is sent. */
  | { type: 'magnet'; string: number; harmonic: number; id: number; source: number; pulsed: boolean }
  /** One pulse of a magnet: it sings from `time` for `length` seconds. */
  | { type: 'pulse'; string: number; time: number; length: number }
  /** Forgets the pulses a string has been sent and has not yet played. */
  | { type: 'cancel'; string: number }
  /** A hand or a key lies on it, or has let go. */
  | { type: 'damp'; string: number; on: boolean }
  /** How loud a source is let through. */
  | { type: 'level'; source: number; level: number }
  | { type: 'params'; values: Partial<WireParams> }
  | { type: 'panic' };
