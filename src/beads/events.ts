/** What a bead is made of, from the deepest sound to the highest. */
export const MATERIALS = ['wood', 'glass', 'metal'] as const;

export interface BeadsParams {
  /** Dark to bright. */
  tone: number;
  /** How long everything rings. */
  ring: number;
  space: number;
  volume: number;
  /** Semitones, applied to everything. */
  bend: number;
}

export const BEADS_SOUND: BeadsParams = { tone: 0.4, ring: 0.45, space: 0.4, volume: 0.8, bend: 0 };

/** Amounts and places run 0..1. */
export type BeadsEvent =
  /**
   * A bead lands. `time` is when, on the audio clock: hits are sent a little ahead and sound exactly then, or at once if that has passed.
   * `material` is a place in MATERIALS, `speed` how hard it lands, `length` how long the rod is that it lands on, which rings the longer for it.
   */
  | { type: 'hit'; id: number; time: number; pitch: number; material: number; speed: number; length: number; x: number; source?: number }
  /** Forgets what a source has been told to play and has not yet. What rings goes on ringing. */
  | { type: 'cancel'; source: number }
  /** How loud a source is let through. */
  | { type: 'level'; source: number; level: number }
  /** Lets go of a note that was held with the pedal or a key, so that it fades sooner. Others ignore it. */
  | { type: 'damp'; id: number }
  | { type: 'params'; values: Partial<BeadsParams> }
  | { type: 'panic' };
