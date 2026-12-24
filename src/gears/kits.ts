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
  /** How long the 808 rings and takes to slide, how far it drops at first, and how much of a torn copy of it is added, for speakers too small for the rest. */
  bass: { ring: number; slide: number; drop: number; dirt: number };
  /** One sine bends another, `ratio` times as fast. */
  keys: { ratio: number; index: number; bright: number; ping: number; rise: number; fade: number; ring: number };
  /** How far the 808 steps back as a kick lands, 0 to 1. */
  duck: number;
}

export const MAKES: Record<Kit, Make> = {
  // Round and warm.
  classic: {
    gain: [0, 0, 0, 0, 0, 0, 0, 0, 0], send: [0.02, 0.2, 0.08, 0.3, 0.18, 0.14, 0, 0.5, 0.1],
    kick: { f: 50, drop: 2.6, fall: 0.03, short: [0.62, 0.11], long: [0.38, 0.3], click: 1, tick: 0.0025, drive: 1 },
    snare: { f: [182, 331], head: 0.055, wires: 1, at: 4200, hiss: 1 },
    hat: { tune: 1, shut: 0.032, at: 8800, low: 6600, noise: 0.3 },
    bass: { ring: 1.8, slide: 0.05, drop: 0.5, dirt: 0 },
    keys: { ratio: 1, index: 1, bright: 0.28, ping: 1, rise: 0.003, fade: 0.12, ring: 1.6 },
    duck: 0,
  },
  // Trap: short hard drums, a long 808 that slides, and bells.
  heavy: {
    gain: [0, 2, 2, 3, 1, 1, -2, 8, 0], send: [0, 0.1, 0.05, 0.15, 0.1, 0.08, 0, 0.6, 0.1],
    kick: { f: 55, drop: 4.5, fall: 0.011, short: [0.9, 0.07], long: [0.1, 0.12], click: 1.5, tick: 0.002, drive: 2 },
    snare: { f: [210, 380], head: 0.022, wires: 0.45, at: 3400, hiss: 2.4 },
    hat: { tune: 1.19, shut: 0.016, at: 9500, low: 7000, noise: 0.4 },
    bass: { ring: 1.4, slide: 0.05, drop: 0.06, dirt: 0.9 },
    keys: { ratio: 3.5, index: 0.9, bright: 0.25, ping: 0, rise: 0.002, fade: 0.3, ring: 0.9 },
    duck: 0.6,
  },
};

/** How far each kind's softer teeth are brought up to its beats: 0 not at all, 1 all the way. */
const EVEN: Record<Kit, Record<Kind, number>> = {
  classic: { kick: 0, snare: 0, hat: 0, perc: 0, bass: 0, keys: 0 },
  heavy: { kick: 1, snare: 1, hat: 0.5, perc: 1, bass: 1, keys: 0 },
};
/** How hard a tooth strikes in a kit, from how hard its place in the bar would have it. */
export const force = (kit: Kit, kind: Kind, weight: number) => weight * Math.min(1, weight / 0.9) ** -EVEN[kit][kind];
