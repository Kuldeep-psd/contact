/** Wires there can be: four chords of three. */
export const WIRES = 12;
/** Strings: each wire has one for your pick and the keys, then one for the loops and magnets, so neither chokes the other. */
export const STRINGS = WIRES * 2;
/** The string loops and magnets play a wire on. */
export const LOOPED = (wire: number) => WIRES + wire;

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
}

export const WIRE_SOUND: WireParams = { drive: 0.55, tone: 0.5, feedback: 0.35, space: 0.6, volume: 0.8, bend: 0 };

/** Amounts and places run 0..1. `string` is a place among the STRINGS. */
export type WireEvent =
  /** Tunes a string, or with pitch 0 lets it go quiet for good. `x` is where it lies, from left to right. */
  | { type: 'tune'; string: number; pitch: number; x: number }
  /**
   * Plucks it, at `time` on the audio clock, or at once if that has passed. `at` is where along it, which is its colour.
   * `mute` is how much a palm lies on it: 0 rings open, about 0.8 is a chug, 1 a dead scratch.
   */
  | { type: 'pluck'; id: number; string: number; time: number; force: number; at: number; mute?: number; source?: number }
  /** A magnet on it sings harmonic `harmonic`, or with 0 it is taken off. */
  | { type: 'magnet'; string: number; harmonic: number; id: number; source: number }
  /** A hand lies on it, or has let go: at `time`, or at once. `source` is whose stroke it is part of, for 'cancel'. */
  | { type: 'damp'; string: number; on: boolean; time?: number; source?: number }
  /** Forgets what a source has sent and has not yet played, from `after` on. */
  | { type: 'cancel'; source: number; after?: number }
  /** How loud a source is let through. */
  | { type: 'level'; source: number; level: number }
  | { type: 'params'; values: Partial<WireParams> }
  | { type: 'panic' };
