import { SOURCES } from '../synth/instrument';
import type { Tempo } from '../tempo';
import type { Kept } from '../timeline';
import type { Tuning } from '../tuning';
import { PULSES } from './events';

/** A wire between two posts, in stage units. `slot` is the string that sounds it, and `pitch` its note. */
export interface Wire {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  slot: number;
  pitch: number;
}

export const lengthOf = (w: { ax: number; ay: number; bx: number; by: number }) => Math.hypot(w.bx - w.ax, w.by - w.ay);

/**
 * The note a length is nearest, as real strings have it: half as long is an octave higher. `root` is the length of the
 * key note, which is rung `size` of `ladder`, a tuning an octave lower so that a little longer than `root` still has notes.
 * Returns the rung, its pitch and the length that sounds it exactly. Never shorter than `least`.
 */
export function snap(length: number, root: number, ladder: Tuning, least: number) {
  const key = ladder.note(ladder.size).pitch;
  const lengthFor = (pitch: number) => root * 2 ** ((key - pitch) / 12);
  const want = key + 12 * Math.log2(root / Math.max(least, length));
  let best = 0;
  for (let i = 1; i < ladder.size * 8; i++) {
    const { pitch } = ladder.note(i);
    if (lengthFor(pitch) < least * 0.999 || pitch < ladder.note(i - 1).pitch) break;
    if (Math.abs(pitch - want) < Math.abs(ladder.note(best).pitch - want)) best = i;
  }
  const { pitch } = ladder.note(best);
  return { step: best, pitch, length: lengthFor(pitch) };
}

/** Where a move from p to q crosses the wire, as a part of its length from a, or undefined if it does not. */
export function crossing(w: { ax: number; ay: number; bx: number; by: number }, px: number, py: number, qx: number, qy: number) {
  const [ux, uy, vx, vy] = [w.bx - w.ax, w.by - w.ay, qx - px, qy - py];
  const d = ux * vy - uy * vx;
  if (Math.abs(d) < 1e-9) return undefined;
  const [wx, wy] = [px - w.ax, py - w.ay];
  const t = (wx * vy - wy * vx) / d;
  const u = (wx * uy - wy * ux) / d;
  // Not on the posts themselves.
  return t > 0.01 && t < 0.99 && u >= 0 && u <= 1 ? t : undefined;
}

/** How far a point is from the wire, and where along it the nearest point is. */
export function nearest(w: { ax: number; ay: number; bx: number; by: number }, x: number, y: number) {
  const [dx, dy] = [w.bx - w.ax, w.by - w.ay];
  const t = Math.max(0, Math.min(1, ((x - w.ax) * dx + (y - w.ay) * dy) / (dx * dx + dy * dy || 1)));
  return { t, far: Math.hypot(w.ax + dx * t - x, w.ay + dy * t - y), side: (dx * (y - w.ay) - dy * (x - w.ax)) / (Math.hypot(dx, dy) || 1) };
}

/**
 * The places a magnet settles on, and the harmonic that sings there: touched at a node, a string gives up the notes that
 * move there and keeps those that rest. Halfway is the octave, a third is the twelfth, a quarter two octaves, a fifth the
 * third above those. Near an end, the note itself.
 */
export const NODES: { t: number; n: number }[] = [
  { t: 0.07, n: 1 }, { t: 0.93, n: 1 },
  ...[2, 3, 4, 5].flatMap((n) => Array.from({ length: n - 1 }, (_, k) => k + 1).filter((k) => gcd(k, n) === 1).map((k) => ({ t: k / n, n }))),
];
function gcd(a: number, b: number): number {
  return b ? gcd(b, a % b) : a;
}
/** The node nearest a place along a wire. */
export const harmonicAt = (t: number) => NODES.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
/** Semitones a harmonic is above the note itself. */
export const above = (n: number) => 12 * Math.log2(n);

/** A magnet on a wire, which makes it sing by itself. `at` is where along it. */
export interface Magnet extends Kept {
  wire: Wire;
  at: number;
  n: number;
  /** A place in PULSES. */
  pulse: number;
  /** Pulses let go of, counting from its start. */
  count: number;
}

const MOST = SOURCES - 2;
/** A still magnet comes round once a bar, for the Sound panel. */
const BAR = 4;
/** How much of its time a pulse sings for: enough to be a note, short enough to be a chug. */
export const SHARE = 0.58;

export class Magnets {
  readonly list: Magnet[] = [];
  /** `others` are what share the parts with magnets. */
  constructor(private readonly tempo: Tempo, private readonly others: () => { slot: number }[] = () => []) {}

  /** Puts one on, on the next sixteenth, and returns the oldest if there was no room for both. */
  add(wire: Wire, at: number, beat: number, pulse = 0) {
    const gone = this.list.length + this.others().length >= MOST ? this.list.shift() : undefined;
    let slot = 0;
    while ([...this.list, ...this.others()].some((m) => m.slot === slot)) slot++;
    const node = harmonicAt(at);
    const m: Magnet = { slot, wire, at: node.t, n: node.n, pulse, start: 0, beats: BAR, count: 0, mute: false, solo: false };
    this.time(m, beat);
    this.list.push(m);
    return { m, gone };
  }
  remove(m: Magnet) {
    const at = this.list.indexOf(m);
    if (at >= 0) this.list.splice(at, 1);
  }

  /** Starts it again on the grid of its pulse, from this beat. */
  time(m: Magnet, beat: number) {
    const every = PULSES[m.pulse] || 0.25;
    m.beats = PULSES[m.pulse] || BAR;
    m.start = Math.ceil(beat / every - 1e-9) * every;
    m.count = 0;
  }
  /** Goes on to its next pace. */
  turn(m: Magnet, beat: number) {
    m.pulse = (m.pulse + 1) % PULSES.length;
    this.time(m, beat);
  }
  /** The beat its next pulse comes on. */
  next(m: Magnet) {
    return m.start + m.count * m.beats;
  }
  /** Skips the pulses that should have come before this beat, while nobody was here to hear them. */
  skip(beat: number) {
    for (const m of this.list) {
      m.start -= Math.max(0, Math.ceil((m.start - beat) / m.beats)) * m.beats;
      m.count = Math.max(0, Math.ceil((beat - m.start) / m.beats));
    }
  }
  /** Calls back for every pulse due by this time, with its beat and how many seconds it sings for. Still ones have none. */
  due(until: number, pulse: (m: Magnet, beat: number, seconds: number) => void) {
    for (const m of this.list) {
      if (!PULSES[m.pulse]) continue;
      for (; this.tempo.timeAt(this.next(m)) <= until; m.count++) {
        const beat = this.next(m);
        pulse(m, beat, this.tempo.timeAt(beat + m.beats * SHARE) - this.tempo.timeAt(beat));
      }
    }
  }
}
