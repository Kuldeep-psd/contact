import type { Kept } from '../timeline';
import { crossing } from './wires';

type Ends = { ax: number; ay: number; bx: number; by: number };
/** A point a hand passed through, in stage units, and when, in seconds. */
export type Dot = { x: number; y: number; t: number };

/** A moment of the hand: where it was, and when, in beats from the start of its loop. `lift` if it was lifted just before; `kind`, how it struck from here, if not as its strum does. */
export type Move = { x: number; y: number; b: number; lift?: true; kind?: number };
/** Beats between strokes, for a strum not played by a hand: once a beat, eighths, sixteenths. */
export const RATES = [1, 0.5, 0.25] as const;
/** The longest loop a strum keeps, in beats. */
export const MOST_BEATS = 16;
/** Steps a kept strum's strokes land on, in beats, and the lengths its loop can be. */
export const STEPS = [1, 0.5, 0.25];
export const LOOPS = [1, 2, 4];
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

/** Where two segments meet, as how far along each (s along the first, t along the second), or nothing if they are parallel. */
function meet(a: P, b: P, c: P, d: P) {
  const [ux, uy, vx, vy] = [b.x - a.x, b.y - a.y, d.x - c.x, d.y - c.y];
  const den = ux * vy - uy * vx;
  if (Math.abs(den) < 1e-9) return undefined;
  const [wx, wy] = [c.x - a.x, c.y - a.y];
  return { s: (wx * vy - wy * vx) / den, t: (wx * uy - wy * ux) / den };
}
type P = { x: number; y: number };

export function turns(trail: Dot[], least = 16) {
  if (!trail.length) return [];
  // Points about half of `least` apart, as places in the trail.
  const at = [0];
  for (let i = 1; i < trail.length; i++) if (Math.hypot(trail[i].x - trail[at.at(-1)!].x, trail[i].y - trail[at.at(-1)!].y) >= least / 2) at.push(i);
  if (at.at(-1) !== trail.length - 1) at.push(trail.length - 1);
  const way = (i: number, j: number) => {
    const [a, b] = [trail[at[i]], trail[at[j]]];
    const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: (b.x - a.x) / d, y: (b.y - a.y) / d };
  };
  const cut: number[] = [];
  let best = { i: -1, cos: -0.5 };
  for (let i = 2; i < at.length - 2; i++) {
    const [u, v] = [way(i - 2, i), way(i, i + 2)];
    const cos = u.x * v.x + u.y * v.y;
    // The sharpest point of each run of reversing ones.
    if (cos < best.cos) best = { i, cos };
    else if (cos >= -0.5 && best.i >= 0) {
      cut.push(at[best.i]);
      best = { i: -1, cos: -0.5 };
    }
  }
  if (best.i >= 0) cut.push(at[best.i]);
  const ends = [0, ...cut, trail.length - 1];
  const out: { from: number; to: number }[] = [];
  for (let k = 1; k < ends.length; k++) if (ends[k] > ends[k - 1]) out.push({ from: ends[k - 1], to: ends[k] });
  const first = trail[0];
  return out.length === 1 && !trail.some((d) => Math.hypot(d.x - first.x, d.y - first.y) > least) ? [] : out;
}

const crosses = (w: Ends, a: P, b: P) => crossing(w, a.x, a.y, b.x, b.y) !== undefined;

/**
 * Whether a hand that strummed back and forth, and has just let go, made a strum to keep: at least PASSES passes over the
 * wires, turning back each time, in the last WINDOW seconds. If so, the straight line they mostly went along, from the end
 * the hand started from, and each of those passes, as its dots.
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
  const on = (d: P) => (d.x - mx) * ux + (d.y - my) * uy;
  let [lo, hi] = [Infinity, -Infinity];
  for (const d of dots) [lo, hi] = [Math.min(lo, on(d)), Math.max(hi, on(d))];
  let line = { ax: mx + ux * lo, ay: my + uy * lo, bx: mx + ux * hi, by: my + uy * hi };
  // Down is away from where the hand came down.
  if (Math.abs(on(dots[0]) - lo) > Math.abs(on(dots[0]) - hi)) line = { ax: line.bx, ay: line.by, bx: line.ax, by: line.ay };
  if (!wires.some((w) => crosses(w, { x: line.ax, y: line.ay }, { x: line.bx, y: line.by }))) return undefined;
  return { ...line, passes: used.map((p) => trail.slice(p.from, p.to + 1)) };
}

/** When a pass first crossed a wire, in seconds. */
function onset(pass: Dot[], wires: Ends[]) {
  for (let i = 1; i < pass.length; i++) {
    const [a, b] = [pass[i - 1], pass[i]];
    let first = Infinity;
    for (const w of wires) {
      const m = meet({ x: w.ax, y: w.ay }, { x: w.bx, y: w.by }, a, b);
      if (m && m.s > 0.01 && m.s < 0.99 && m.t >= 0 && m.t <= 1) first = Math.min(first, m.t);
    }
    if (first < Infinity) return a.t + (b.t - a.t) * first;
  }
  return undefined;
}
const nearest = <T extends number>(choices: readonly T[], v: number) => choices.reduce((a, c) => (Math.abs(Math.log2(c / v)) < Math.abs(Math.log2(a / v)) ? c : a));

/**
 * The passes of a kept strum made tight: each struck on the nearest step of the beat its hand mostly kept (beats, eighths or
 * sixteenths), as fast and hard as it was, and nothing of the hand slowing as it began or stopped. The loop is the steady
 * part, made 1, 2 or 4 beats: cut where it ran over, and gone on with, the way it was going, where it fell short.
 * `beatOf` turns a dot's time into a beat.
 */
export function tightened(passes: Dot[][], wires: Ends[], beatOf: (t: number) => number) {
  let hits = passes.flatMap((p) => {
    const o = onset(p, wires);
    return o === undefined ? [] : [{ p, o: beatOf(o) }];
  });
  const gaps = hits.slice(1).map((h, i) => h.o - hits[i].o);
  const mid = gaps.length ? [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)] : 1;
  // A hand slowing to stop, or still finding its pace, is not the strum.
  while (hits.length > 2 && hits.at(-1)!.o - hits.at(-2)!.o > 1.5 * mid) hits = hits.slice(0, -1);
  while (hits.length > 2 && hits[1].o - hits[0].o > 1.5 * mid) hits = hits.slice(1);
  const step = nearest(STEPS, mid);
  const on: number[] = [];
  for (const h of hits) on.push(Math.max(Math.round(h.o / step) * step, on.length ? on.at(-1)! + step : -Infinity));
  const start = on[0];
  const beats = Math.min(4, nearest(LOOPS, Math.max(1, on.at(-1)! - start + step)));
  // Fallen short: on with the same strokes, each as the one two before it, so that down and up still take turns.
  const pattern = on.slice(1).map((b, i) => b - on[i]);
  for (let k = 0; on.at(-1)! + (pattern[k % pattern.length] ?? step) < start + beats - 1e-9 && k < 64; k++) {
    on.push(on.at(-1)! + (pattern[k % pattern.length] ?? step));
    hits.push(hits[hits.length - 2] ?? hits[0]);
  }
  const moves: Move[] = [];
  hits.forEach((h, i) => {
    if (on[i] >= start + beats - 1e-9) return;
    h.p.forEach((d, j) => moves.push({ x: d.x, y: d.y, b: on[i] - start + beatOf(d.t) - h.o, ...(j === 0 && { lift: true as const }) }));
  });
  return { start, beats, step, moves };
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
/**
 * Where a ghost's accents fall in a bar of sixteenths: a funk figure, a rock push, the off-beat skank, and driving eighths.
 * Its hand never stops: down on every beat and eighth, up between, striking or passing over the strings.
 */
export const GROOVES = [
  [1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 0],
  [1, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 1, 0, 1, 0],
  [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0],
  [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 1],
];
/**
 * A ghost's two bars of strumming along a line, as a good player's: how much it plays rising and falling from `from` to `to`
 * (0..1) like a gust. Quiet, it lets open chords ring on the beat, rolled slowly; as it builds, eighths come in, muted between
 * the accents; at full tilt every sixteenth is struck, accents hard and open, the rest dead and choked. Harder is quicker.
 */
export function groove(line: Ends, accents: number[], from: number, to: number): Move[] {
  const ends = [{ x: line.ax, y: line.ay }, { x: line.bx, y: line.by }];
  const out: Move[] = [];
  for (let k = 0; k < 32; k++) {
    const step = k % 16;
    const it = from + ((to - from) * k) / 31;
    const accent = accents[step] === 1;
    // A little swing on the sixteenths between.
    const b = k * 0.25 + (k % 2 ? 0.03 : 0);
    let kind = 0;
    let roll: number;
    if (accent && (it > 0.3 || step % 4 === 0)) roll = 0.025 + 0.12 * (1 - it);
    else if (!accent && it > 0.75) [kind, roll] = [k % 4 === 3 ? 2 : 1, 0.035];
    else if (!accent && it > 0.45 && k % 2 === 0) [kind, roll] = [1, 0.05];
    else if (it <= 0.3 && step % 8 === 0) roll = 0.16;
    else continue;
    const up = k % 2;
    out.push({ ...ends[up], b, lift: true, kind }, { ...ends[1 - up], b: b + roll, kind });
  }
  return out;
}
/** A line for a ghost to strum: across three or four wires if it can, as a guitarist's chord, or as many as there are. */
export function voicing<W extends Ends>(wires: W[], rand = Math.random): Ends | undefined {
  let best: Ends | undefined;
  let score = -Infinity;
  for (let i = 0; i < 40 && wires.length; i++) {
    const w = wires[Math.floor(rand() * wires.length)];
    const t = 0.25 + 0.5 * rand();
    const [x, y] = [w.ax + (w.bx - w.ax) * t, w.ay + (w.by - w.ay) * t];
    const turn = Math.atan2(w.by - w.ay, w.bx - w.ax) + Math.PI / 2 + (rand() - 0.5) * 0.9;
    const half = 110 + 130 * rand();
    const [dx, dy] = [Math.cos(turn) * half, Math.sin(turn) * half];
    const line = { ax: x - dx, ay: y - dy, bx: x + dx, by: y + dy };
    const n = across(line, wires).length;
    const it = n ? -Math.abs(n - 3.5) : -Infinity;
    if (it > score) [best, score] = [line, it];
  }
  return best;
}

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
  due<W extends Ends>(until: number, wires: W[], play: (s: Strum, wire: W, t: number, beat: number, speed: number, kind: number) => void) {
    for (const s of this.list) {
      if (until <= s.done) continue;
      // A pass may begin a little before its loop does, and end after it.
      for (let k = Math.floor((s.done - s.start) / s.beats) - 1; s.start + (k - 1) * s.beats <= until; k++) {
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
            if (beat > s.done && beat <= until) play(s, w, m.s, beat, speed, b.kind ?? s.kind);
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
