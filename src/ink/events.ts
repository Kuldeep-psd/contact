/** Tones that can sound at once: eight inks that stay, and four for hands and keys that pass. */
export const TONES = 12;

export interface InkParams {
  /** Dark to bright. */
  tone: number;
  /** How much two inks change each other's sound where they are mixed. */
  blend: number;
  space: number;
  volume: number;
  /** Semitones, applied to everything. */
  bend: number;
}

export const INK_SOUND: InkParams = { tone: 0.4, blend: 0.6, space: 0.5, volume: 0.8, bend: 0 };

/** How one ink lies in the water now. All 0..1. */
export interface Lie {
  /** How much of it there is: how loud. */
  amount: number;
  /** Where most of it is. */
  x: number;
  /** 0 at the bottom of the screen, 1 at the top: how bright. */
  high: number;
  /** 0 is one tight drop, a clear and steady tone. 1 is all over the water: wide, soft and many-voiced. */
  spread: number;
  /** How fast the water moves where it is: still is smooth, fast is rough and breathy. */
  flow: number;
}

/** Everything slides to what it is told, over about the time between two tellings. */
export type InkEvent =
  /** Starts a tone, or if `id` is the one sounding there, only hands it to another source. */
  | ({ type: 'tone'; tone: number; id: number; pitch: number; source?: number; level?: number } & Lie)
  | ({ type: 'lie'; tone: number } & Lie)
  /** How much each tone is mixed with each other one, 0..1: TONES rows of TONES, the same both ways. */
  | { type: 'mix'; values: Float32Array }
  /** How loud it is let through. */
  | { type: 'level'; tone: number; level: number }
  /** It fades away. */
  | { type: 'let'; tone: number }
  | { type: 'params'; values: Partial<InkParams> }
  | { type: 'panic' };
