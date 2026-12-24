import type { Kind, Kit } from './events';

/** How one set of sounds is made. Times are in seconds, frequencies in Hz; lists go by place in SOUNDS. */
export interface Make {
  /** Louder or softer than Classic's, in dB, and how much goes to the room. */
  gain: number[];
  send: number[];
  /** A sine that falls to `f` from `drop` times as much above it, in a short part and a long one, with a click. */
  kick: { f: number; drop: number; fall: number; short: [number, number]; long: [number, number]; click: number; tick: number; drive: number };
  /** Two modes of the head, and how long the wires under it rattle, where, and how loud. */
  snare: { f: [number, number]; head: number; wires: number; at: number; hiss: number };
  hat: { tune: number; shut: number; at: number; low: number; noise: number };
  /** How long the 808 rings and takes to slide, how far it drops at first, and how much of a torn copy of it is added, for speakers too small for the rest; how much of its second and third harmonics; and the longest it is held. */
  bass: { ring: number; slide: number; drop: number; dirt: number; over?: [number, number]; most?: number };
  /** One sine bends another, `ratio` times as fast, or with `saw` there are three saws a little apart, as slow strings. `most` is the longest a note is held, as a chop off a record is. */
  keys: { ratio: number; index: number; bright: number; ping: number; rise: number; fade: number; ring: number; saw?: boolean; most?: number };
  /** How far the 808 steps back as a kick lands, 0 to 1. */
  duck: number;
  /** The drums as an old sampler or a worn cassette has them: how many times a second they are looked at, and how many levels there are each side of nothing. */
  grit?: [number, number];
}

export const MAKES: Record<Kit, Make> = {
  // Round and warm.
  classic: {
    gain: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], send: [0.02, 0.2, 0.08, 0.3, 0.18, 0.14, 0, 0.5, 0.1, 0.2, 0.25],
    kick: { f: 50, drop: 2.6, fall: 0.03, short: [0.62, 0.11], long: [0.38, 0.3], click: 1, tick: 0.0025, drive: 1 },
    snare: { f: [182, 331], head: 0.055, wires: 1, at: 4200, hiss: 1 },
    hat: { tune: 1, shut: 0.032, at: 8800, low: 6600, noise: 0.3 },
    bass: { ring: 1.8, slide: 0.05, drop: 0.5, dirt: 0 },
    keys: { ratio: 1, index: 1, bright: 0.28, ping: 1, rise: 0.003, fade: 0.12, ring: 1.6 },
    duck: 0,
  },
  // Boom bap: drums off an old sampler, a plucked bass, and a piano chopped off a record.
  crunchy: {
    gain: [2, 3, -2, 1, 1, 0, 0, 4, 0, 1, 1], send: [0.02, 0.32, 0.06, 0.3, 0.2, 0.1, 0, 0.35, 0.1, 0.2, 0.15],
    kick: { f: 58, drop: 1.8, fall: 0.018, short: [0.85, 0.075], long: [0.15, 0.14], click: 1.6, tick: 0.006, drive: 1.5 },
    snare: { f: [195, 310], head: 0.032, wires: 0.55, at: 2600, hiss: 1.9 },
    hat: { tune: 0.9, shut: 0.03, at: 6200, low: 4200, noise: 0.8 },
    bass: { ring: 0.7, slide: 0.004, drop: 0.2, dirt: 0, over: [0.25, 0.1], most: 0.7 },
    keys: { ratio: 1, index: 0.8, bright: 0.2, ping: 0.6, rise: 0.002, fade: 0.015, ring: 1.2, most: 0.32 },
    duck: 0.3, grit: [19300, 2047],
  },
  // Trap: short hard drums, a long 808 that slides, and bells.
  heavy: {
    gain: [0, 2, 2, 3, 1, 1, -2, 8, 0, 1, 1], send: [0, 0.1, 0.05, 0.15, 0.1, 0.08, 0, 0.6, 0.1, 0.2, 0.25],
    kick: { f: 55, drop: 4.5, fall: 0.011, short: [0.9, 0.07], long: [0.1, 0.12], click: 1.5, tick: 0.002, drive: 2 },
    snare: { f: [210, 380], head: 0.022, wires: 0.45, at: 3400, hiss: 2.4 },
    hat: { tune: 1.19, shut: 0.016, at: 9500, low: 7000, noise: 0.4 },
    bass: { ring: 1.4, slide: 0.05, drop: 0.06, dirt: 0.9 },
    keys: { ratio: 3.5, index: 0.9, bright: 0.25, ping: 0, rise: 0.002, fade: 0.3, ring: 0.9 },
    duck: 0.6,
  },
  // Memphis: rough drums off a worn cassette, and slow strings.
  dark: {
    gain: [-2.5, 3, 2, 2, 1, 1, -1, 1, 0, 2, 0], send: [0.02, 0.25, 0.1, 0.3, 0.2, 0.15, 0, 0.7, 0.1, 0.3, 0.4],
    kick: { f: 50, drop: 1.2, fall: 0.008, short: [0.62, 0.12], long: [0.35, 0.25], click: 1.2, tick: 0.003, drive: 2.2 },
    snare: { f: [208, 394], head: 0.03, wires: 0.6, at: 3000, hiss: 1.8 },
    hat: { tune: 0.89, shut: 0.024, at: 7000, low: 5200, noise: 0.4 },
    bass: { ring: 1, slide: 0.002, drop: 0.3, dirt: 0.3 },
    keys: { ratio: 1, index: 1, bright: 1, ping: 0, rise: 0.25, fade: 0.22, ring: 6, saw: true },
    duck: 0.4, grit: [22000, 127],
  },
};

/** How far each kind's softer teeth are brought up to its beats: 0 not at all, 1 all the way, and below 0 they are softer still. */
const EVEN: Record<Kit, Record<Kind, number>> = {
  classic: { kick: 0, snare: 0, hat: 0, perc: 0, bass: 0, keys: 0, extra: 0 },
  crunchy: { kick: -1, snare: -3, hat: -2, perc: -2, bass: 0, keys: 0, extra: 0 },
  heavy: { kick: 1, snare: 1, hat: 0.5, perc: 1, bass: 1, keys: 0, extra: 0 },
  dark: { kick: 0, snare: 0, hat: -2, perc: 0, bass: 0, keys: 0, extra: 0 },
};
/** How hard a tooth strikes in a kit, from how hard its place in the bar would have it. */
export const force = (kit: Kit, kind: Kind, weight: number) => weight * Math.min(1, weight / 0.9) ** -EVEN[kit][kind];
