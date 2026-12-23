export interface TapeParams {
  /** How worn the tape is: hiss, softer highs and more saturation. */
  age: number;
  /** How unsteady it runs: wow and flutter. */
  wow: number;
  space: number;
  volume: number;
  /** Semitones, for the keys. Tapes stay at the speed of the beat. */
  bend: number;
}

export const TAPE_SOUND: TapeParams = { age: 0.45, wow: 0.35, space: 0.35, volume: 0.8, bend: 0 };

/** Beats and places, as the page counts them. */
export type TapeEvent =
  /**
   * What is on a tape, at the tempo of the moment: `beats` of sound in `data`, mono. Its beat 0 passed the head on beat `start`.
   * From `at`, on the audio clock, it is played in place of what was there.
   */
  | { type: 'tape'; source: number; data: Float32Array; beats: number; start: number; at: number }
  /** The tape is taken off. */
  | { type: 'erase'; source: number }
  /** The beat there is at a moment, and how fast it goes from there. */
  | { type: 'tempo'; beat: number; time: number; bpm: number }
  /**
   * A hand on a tape, and the speed it holds it to: 0 stops it, near 1 drags or pushes it. Null lets go, and then it comes
   * back up to speed and to where it would have been.
   */
  | { type: 'hand'; source: number; speed: number | null }
  /** How loud a source is let through. */
  | { type: 'level'; source: number; level: number }
  /** A key of the electric piano. */
  | { type: 'note'; id: number; pitch: number; vel: number }
  | { type: 'damp'; id: number }
  | { type: 'params'; values: Partial<TapeParams> }
  | { type: 'panic' };
