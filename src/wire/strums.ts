import type { Kept } from '../timeline';
import { crossing } from './wires';

type Ends = { ax: number; ay: number; bx: number; by: number };
/** A point a hand passed through, in stage units, and when, in seconds. */
export type Dot = { x: number; y: number; t: number };

/** A moment of the hand: where it was, and when, in beats from the start of its loop. */
export type Move = { x: number; y: number; b: number };
/** Beats between strokes, for a strum not played by a hand: once a beat, eighths, sixteenths. */
export const RATES = [1, 0.5, 0.25] as const;
/** The longest loop a strum keeps, in beats. */
export const MOST_BEATS = 16;
/** Passes back and forth, at the least, that make a strum that is kept, and the seconds they must come in, or beats if longer. */
export const PASSES = 3;
export const WINDOW = 2.5;
const WINDOW_BEATS = 4;
/** Seconds a hand may hold still after its last pass and, let go, still keep the strum. */
export const STILL = 1.2;

/**
 * A strum that keeps going by itself: the hand that strummed it, going on just as it went, over and over, every `beats`
 * from `start`. It plays the wires the hand's moves cross, whatever they are now. It is drawn as the line the hand mostly
 * went along, from a to b.
 */
export interface Strum extends Kept, Ends {
  /** A place in KINDS. */
  kind: number;
  moves: Move[];
  /** The beat it has been sent up to. */
  done: number;
}

/** Where a hand's path turned back: each pass, as the first and last of its dots. Moves shorter than `least` do not count. */
export function turns(trail: Dot[], least = 16) {
  const out: { from: number; to: number }[] = [];
  if (!trail.length) return out;
  let from = 0;
  let far = 0;
  let dir: { x: number; y: number } | undefined;
  for (let i = 1; i < trail.length; i++) {
    const [s, f, p] = [trail[from], trail[far], trail[i]];
    if (!dir) {
      const d = Math.hypot(p.x - s.x, p.y - s.y);
      if (d > least) dir = { x: (p.x - s.x) / d, y: (p.y - s.y) / d };
      far = i;
      continue;
    }
    const along = (q: Dot) => (q.x - s.x) * dir!.x + (q.y - s.y) * dir!.y;
    if (along(p) >= along(f)) far = i;
    else if (along(f) - along(p) > least) {
      out.push({ from, to: far });
      from = far;
      far = i;
      const d = Math.hypot(p.x - f.x, p.y - f.y);
      dir = { x: (p.x - f.x) / d, y: (p.y - f.y) / d };
    }
  }
  if (dir) out.push({ from, to: far });
  return out;
}

/** Where two segments meet, as how far along each (s along the first, t along the second), or nothing if they are parallel. */
function meet(a: P, b: P, c: P, d: P) {
  const [ux, uy, vx, vy] = [b.x - a.x, b.y - a.y, d.x - c.x, d.y - c.y];
  const den = ux * vy - uy * vx;
  if (Math.abs(den) < 1e-9) return undefined;
  const [wx, wy] = [c.x - a.x, c.y - a.y];
  return { s: (wx * vy - wy * vx) / den, t: (wx * uy - wy * ux) / den };
}
type P = { x: number; y: number };

const crosses = (w: Ends, a: { x: number; y: number }, b: { x: number; y: number }) => crossing(w, a.x, a.y, b.x, b.y) !== undefined;

/**
 * Whether a hand that strummed back and forth, and has just let go, made a strum to keep: at least PASSES passes over the
 * wires, turning back each time, in the last WINDOW seconds. If so, the straight line they went along, from the end the
 * hand started from, and the dots of those passes, to be gone over again just as they were.
 */
export function keepable(trail: Dot[], wires: Ends[], beatSeconds: number, now = trail.at(-1)?.t ?? 0) {
  const all = turns(trail);
  const over = (p: { from: number; to: number }) => {
    for (let i = p.from; i < p.to; i++) if (wires.some((w) => crosses(w, trail[i], trail[i + 1]))) return true;
    return false;
  };
  const used: { from: number; to: number }[] = [];
  const window = Math.max(WINDOW, WINDOW_BEATS * beatSeconds);
  for (let i = all.length - 1; i >= 0; i--) {
    const p = all[i];
    if (trail[p.from].t < now - window) break;
    // What the hand did after it stopped strumming, as it was let go, does not count.
    if (!over(p)) {
      if (used.length) break;
      continue;
    }
    used.unshift(p);
  }
  if (used.length < PASSES || now - trail[used.at(-1)!.to].t > STILL) return undefined;
  const dots = trail.slice(used[0].from, used.at(-1)!.to + 1);
  // The way they mostly went, and how far each way.
  const n = dots.length;
  const mx = dots.reduce((a, d) => a + d.x, 0) / n;
  const my = dots.reduce((a, d) => a + d.y, 0) / n;
  let [xx, yy, xy] = [0, 0, 0];
  for (const d of dots) [xx, yy, xy] = [xx + (d.x - mx) ** 2, yy + (d.y - my) ** 2, xy + (d.x - mx) * (d.y - my)];
  const turn = 0.5 * Math.atan2(2 * xy, xx - yy);
  const [ux, uy] = [Math.cos(turn), Math.sin(turn)];
  const along = (d: { x: number; y: number }) => (d.x - mx) * ux + (d.y - my) * uy;
  let [lo, hi] = [Infinity, -Infinity];
  for (const d of dots) [lo, hi] = [Math.min(lo, along(d)), Math.max(hi, along(d))];
  let line = { ax: mx + ux * lo, ay: my + uy * lo, bx: mx + ux * hi, by: my + uy * hi };
  // Down is away from where the hand came down.
  if (Math.abs(along(trail[0]) - lo) > Math.abs(along(trail[0]) - hi)) line = { ax: line.bx, ay: line.by, bx: line.ax, by: line.ay };
  if (!wires.some((w) => crosses(w, { x: line.ax, y: line.ay }, { x: line.bx, y: line.by }))) return undefined;
  return { ...line, dots };
}

/**
 * The moves of a hand that strummed, as a loop: from the beat it began, nudged mostly onto the nearest sixteenth, for as
 * many whole beats as it went on, or a little less. `beatOf` turns a dot's time into a beat.
 */
export function looped(dots: Dot[], beatOf: (t: number) => number) {
  const first = beatOf(dots[0].t);
  // Mostly in time, with a little of yours left in.
  const start = first + (Math.round(first * 4) / 4 - first) * 0.85;
  const lasted = beatOf(dots.at(-1)!.t) - start;
  const beats = Math.min(MOST_BEATS, Math.max(1, Math.ceil(lasted - 0.1)));
  const moves = dots.map((d) => ({ x: d.x, y: d.y, b: beatOf(d.t) - start })).filter((m) => m.b >= 0 && m.b < beats);
  return { start, beats, moves };
}

/** Moves like a hand's, for a strum no hand played: a quick stroke across from one end to the other every so many beats, and back. */
export function strokesAlong(line: Ends, every: number, beats = 4): Move[] {
  const quick = Math.min(0.12, every * 0.4);
  const ends = [{ x: line.ax, y: line.ay }, { x: line.bx, y: line.by }];
  const out: Move[] = [];
  for (let k = 0; k * every < beats; k++) {
    const [from, to] = [ends[k % 2], ends[(k + 1) % 2]];
    out.push({ ...from, b: k * every }, { ...to, b: k * every + quick });
  }
  return out;
}

/** The wires a strum crosses, with where along it (`u`, from a) and where along each wire (`t`), from a to b. */
export function across<W extends Ends>(s: Ends, wires: W[]) {
  const out: { wire: W; u: number; t: number }[] = [];
  for (const w of wires) {
    const t = crossing(w, s.ax, s.ay, s.bx, s.by);
    if (t === undefined) continue;
    const u = crossing({ ax: s.ax, ay: s.ay, bx: s.bx, by: s.by }, w.ax, w.ay, w.bx, w.by) ?? 0.5;
    out.push({ wire: w, u, t });
  }
  return out.sort((a, b) => a.u - b.u);
}

/** Where along a line a point lies, 0 at a and 1 at b. */
export function along(line: Ends, x: number, y: number) {
  const [dx, dy] = [line.bx - line.ax, line.by - line.ay];
  return ((x - line.ax) * dx + (y - line.ay) * dy) / (dx * dx + dy * dy || 1);
}

export class Strums {
  readonly list: Strum[] = [];

  /** Keeps one going, sent from `done` on. */
  add(line: Ends, moves: Move[], start: number, beats: number, kind: number, slot: number, done: number) {
    const s: Strum = { ...line, moves, start, beats, kind, slot, done, mute: false, solo: false };
    this.list.push(s);
    return s;
  }
  remove(s: Strum) {
    const at = this.list.indexOf(s);
    if (at >= 0) this.list.splice(at, 1);
  }
  /** Leaves out what should have sounded before this beat, while nobody was here to hear it. */
  skip(beat: number) {
    for (const s of this.list) s.done = Math.max(s.done, beat);
  }
  /**
   * Calls back for every wire the hand's moves cross, on the beat it crossed it in its loop, from what was sent last up
   * to `until`: where along the wire, and how fast the hand was going, in stage units a beat.
   */
  due<W extends Ends>(until: number, wires: W[], play: (s: Strum, wire: W, t: number, beat: number, speed: number) => void) {
    for (const s of this.list) {
      if (until <= s.done) continue;
      for (let k = Math.floor((s.done - s.start) / s.beats); s.start + k * s.beats <= until; k++) {
        const base = s.start + k * s.beats;
        for (let i = 1; i < s.moves.length; i++) {
          const [a, b] = [s.moves[i - 1], s.moves[i]];
          if (base + b.b <= s.done || base + a.b > until) continue;
          const speed = Math.hypot(b.x - a.x, b.y - a.y) / Math.max(b.b - a.b, 1e-4);
          for (const w of wires) {
            const m = meet({ x: w.ax, y: w.ay }, { x: w.bx, y: w.by }, a, b);
            // Not on the posts themselves.
            if (!m || m.s <= 0.01 || m.s >= 0.99 || m.t < 0 || m.t >= 1) continue;
            const beat = base + a.b + (b.b - a.b) * m.t;
            if (beat > s.done && beat <= until) play(s, w, m.s, beat, speed);
          }
        }
      }
      s.done = until;
    }
  }
  /** Where its hand is at a beat: between two of its moves, or still where it last was until its loop comes round. */
  hand(s: Strum, beat: number) {
    const b = ((((beat - s.start) % s.beats) + s.beats) % s.beats);
    const { moves } = s;
    if (!moves.length) return { x: (s.ax + s.bx) / 2, y: (s.ay + s.by) / 2 };
    if (b <= moves[0].b) return moves[0];
    for (let i = 1; i < moves.length; i++)
      if (b <= moves[i].b) {
        const [p, q] = [moves[i - 1], moves[i]];
        const k = (b - p.b) / Math.max(q.b - p.b, 1e-6);
        return { x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k };
      }
    return moves.at(-1)!;
  }
}
