import type { Kept } from '../timeline';
import { crossing } from './wires';

type Ends = { ax: number; ay: number; bx: number; by: number };
/** A point a hand passed through, in stage units, and when, in seconds. */
export type Dot = { x: number; y: number; t: number };

/** A moment of the hand: where it was, and when, in beats from the start of its loop. `lift` if it was lifted just before. */
export type Move = { x: number; y: number; b: number; lift?: true };
/** Beats between strokes, for a strum not played by a hand: once a beat, eighths, sixteenths. */
export const RATES = [1, 0.5, 0.25] as const;
/** The longest loop a strum keeps, in beats. */
export const MOST_BEATS = 16;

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

/** Where two segments meet, as how far along each (s along the first, t along the second), or nothing if they are parallel. */
function meet(a: P, b: P, c: P, d: P) {
  const [ux, uy, vx, vy] = [b.x - a.x, b.y - a.y, d.x - c.x, d.y - c.y];
  const den = ux * vy - uy * vx;
  if (Math.abs(den) < 1e-9) return undefined;
  const [wx, wy] = [c.x - a.x, c.y - a.y];
  return { s: (wx * vy - wy * vx) / den, t: (wx * uy - wy * ux) / den };
}
type P = { x: number; y: number };

/**
 * What was strummed between two beats, as a loop to go on with: every stroke, just as it went, from the beat recording
 * began, nudged mostly onto the nearest sixteenth, for as many whole beats as it went on, or a little less. Drawn as the
 * line the hand mostly went along. Nothing if no stroke crossed a wire. `beatOf` turns a dot's time into a beat.
 */
export function recorded<W extends Ends>(strokes: Dot[][], from: number, to: number, beatOf: (t: number) => number, wires: W[]) {
  // Mostly in time, with a little of yours left in.
  const start = from + (Math.round(from * 4) / 4 - from) * 0.85;
  const beats = Math.min(MOST_BEATS, Math.max(1, Math.ceil(to - start - 0.1)));
  const moves: Move[] = [];
  for (const stroke of strokes) {
    const some = stroke.map((d) => ({ x: d.x, y: d.y, b: beatOf(d.t) - start })).filter((m) => m.b >= 0 && m.b < beats);
    if (some.length > 1) moves.push({ ...some[0], lift: true }, ...some.slice(1));
  }
  const crossed = moves.some((m, i) => i > 0 && !m.lift && wires.some((w) => crossing(w, moves[i - 1].x, moves[i - 1].y, m.x, m.y) !== undefined));
  if (!crossed) return undefined;
  // The way the hand mostly went, and how far each way.
  const n = moves.length;
  const mx = moves.reduce((a, d) => a + d.x, 0) / n;
  const my = moves.reduce((a, d) => a + d.y, 0) / n;
  let [xx, yy, xy] = [0, 0, 0];
  for (const d of moves) [xx, yy, xy] = [xx + (d.x - mx) ** 2, yy + (d.y - my) ** 2, xy + (d.x - mx) * (d.y - my)];
  const turn = 0.5 * Math.atan2(2 * xy, xx - yy);
  const [ux, uy] = [Math.cos(turn), Math.sin(turn)];
  const on = (d: { x: number; y: number }) => (d.x - mx) * ux + (d.y - my) * uy;
  let [lo, hi] = [Infinity, -Infinity];
  for (const d of moves) [lo, hi] = [Math.min(lo, on(d)), Math.max(hi, on(d))];
  let line = { ax: mx + ux * lo, ay: my + uy * lo, bx: mx + ux * hi, by: my + uy * hi };
  // a is the end the hand began from.
  if (Math.abs(on(moves[0]) - lo) > Math.abs(on(moves[0]) - hi)) line = { ax: line.bx, ay: line.by, bx: line.ax, by: line.ay };
  return { line, start, beats, moves };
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
          if (b.lift || base + b.b <= s.done || base + a.b > until) continue;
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
