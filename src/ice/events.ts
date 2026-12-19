/** Sheets on the water, then spare voices for notes that have no sheet (MIDI). */
export const SHEETS = 14;
export const VOICES = SHEETS + 8;
/** Partials in one sheet's ring. Their levels are reported for the picture. */
export const PARTIALS = 5;

export interface IceParams {
  /** Dark to bright. */
  tone: number;
  /** How long ice rings. */
  ring: number;
  /** How hard a tap lands: 0 is a swell with no knock. */
  strike: number;
  space: number;
  volume: number;
  /** Semitones, applied to everything. */
  bend: number;
}

export const ICE_SOUND: IceParams = { tone: 0.45, ring: 0.5, strike: 0.5, space: 0.35, volume: 0.8, bend: 0 };

/** `at` is in seconds on the engine's clock; anything in the past happens now. Places and amounts run 0..1. */
export type IceEvent =
  /** The note of each voice from 0 up. Sounding ones glide there. */
  | { type: 'tune'; pitches: number[] }
  /** Where each voice is from 0 up: left to right, near to far. */
  | { type: 'place'; xs: number[]; ys: number[] }
  /** `soft` is a wave arriving rather than a hand: no knock, and a slower rise. `pitch` retunes a spare voice first. */
  | { type: 'tap'; voice: number; vel: number; bright: number; soft?: boolean; source?: number; pitch?: number; at?: number; hand?: boolean }
  /** A hand moving on the ice. It lapses after 0.15 s unless sent again. */
  | { type: 'rub'; voice: number; speed: number; bright: number; source?: number; at?: number }
  /** A hand resting on the ice: 0 rings freely, 1 closes it within about a second. */
  | { type: 'damp'; voice: number; amount: number }
  | { type: 'params'; values: Partial<IceParams> }
  /** Drops what has been asked for but is yet to sound: all of it, or only one source's, one voice's, or the answers to a hand. */
  | { type: 'calm'; source?: number; voice?: number; hand?: boolean }
  | { type: 'panic' };
