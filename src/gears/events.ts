/** What a gear can be. The page knows these; Perc is a clap, a rim, a shaker or a cowbell, and Extra one of a ready-made pack. */
export const KINDS = ['kick', 'snare', 'hat', 'perc', 'bass', 'keys', 'extra'] as const;
export type Kind = (typeof KINDS)[number];
/** What the engine can sound: the drums, the 808, one note of a chord, the click of a tooth snapping or a pick moving, a cowbell, and one of a ready-made pack. */
export const SOUNDS = ['kick', 'snare', 'hat', 'clap', 'rim', 'shaker', 'bass', 'keys', 'tick', 'bell', 'extra'] as const;
export type Sound = (typeof SOUNDS)[number];

/** The sets of sounds there are, in the order the button goes through them. */
export const KITS = ['classic', 'crunchy', 'heavy', 'dark'] as const;
export type Kit = (typeof KITS)[number];

export interface GearsParams {
  /** Dark to bright. */
  tone: number;
  space: number;
  volume: number;
  /** Semitones, applied to the 808 and the keys. */
  bend: number;
}

export const GEARS_SOUND: GearsParams = { tone: 0.5, space: 0.35, volume: 0.8, bend: 0 };

/** Amounts and places run 0..1. */
export type GearsEvent =
  /**
   * A tooth meets a pick. `time` is when, on the audio clock: hits are sent a little ahead and sound exactly then, or at once if that has passed.
   * `sound` is a place in SOUNDS. `pitch` is the MIDI note of the 808, the keys and the cowbell; for the drums it is how far they are tuned, in semitones.
   * `length` is the seconds until the next tooth of that ring: an 808 or a chord holds that long, and a hat stays open.
   * `kit` is a place in KITS. With a `roll`, a hat strikes three times more, that many seconds apart.
   * `bit` is which of the pack an Extra plays, a place in EXTRAS.
   */
  | { type: 'hit'; id: number; time: number; sound: number; pitch: number; vel: number; length: number; x: number; kit?: number; roll?: number; bit?: number; source?: number }
  /** Forgets what a source has been told to play and has not yet, or only what comes after `after` on the audio clock. What rings goes on ringing. */
  | { type: 'cancel'; source: number; after?: number }
  /** How loud a source is let through. */
  | { type: 'level'; source: number; level: number }
  /** Lets go of a note that a key holds: the 808 and the keys fade, a hat closes. Others ignore it. */
  | { type: 'damp'; id: number }
  /** The recordings of the pack, end to end, as extras.flac has them. */
  | { type: 'pack'; data: Float32Array }
  | { type: 'params'; values: Partial<GearsParams> }
  | { type: 'panic' };
