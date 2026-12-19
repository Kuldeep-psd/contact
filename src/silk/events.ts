/** Chords that can sound at once: hands, pins, keys (a chord of one note) and those still fading. */
export const GROUPS = 24;
/** Notes in a chord, from the first heard to the last to open. */
export const NOTES = 5;

export interface SilkParams {
  /** Dark to bright. */
  tone: number;
  /** How slowly chords rise and fade. */
  swell: number;
  space: number;
  volume: number;
  /** Semitones, applied to everything. */
  bend: number;
}

export const SILK_SOUND: SilkParams = { tone: 0.4, swell: 0.35, space: 0.5, volume: 0.8, bend: 0 };

/** Everything happens as it arrives; what changes slides there. Amounts and places run 0..1. */
export type SilkEvent =
  /**
   * Starts a chord. The page names it with an `id`; saying it again while it sounds only moves it, or hands it to another `source`.
   * `pull` is how far the cloth is drawn: louder, and more of the notes. `open` is its vowel, from "oo" to "ah".
   */
  | { type: 'chord'; group: number; id: number; pitches: number[]; source?: number; x: number; pull: number; open: number; level?: number }
  | { type: 'pull'; group: number; pull: number; open: number; x: number }
  /** How loud it is let through. */
  | { type: 'level'; group: number; level: number }
  /** It settles back and fades. */
  | { type: 'let'; group: number }
  | { type: 'params'; values: Partial<SilkParams> }
  | { type: 'panic' };
