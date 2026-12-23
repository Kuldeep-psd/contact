import type { Tempo } from '../tempo';
import type { Kept } from '../timeline';
import { crossing, nearest } from './wires';

type Ends = { ax: number; ay: number; bx: number; by: number };
/** A point a hand passed through, in stage units, and when, in seconds. */
export type Dot = { x: number; y: number; t: number };
export type P = { x: number; y: number };
/** The most points a kept strum's path has. */
export const POINTS = 40;

/** Beats one pass across takes, at each pace: once a beat, eighths, sixteenths. */
export const RATES = [1, 0.5, 0.25] as const;
export const RATE_NAMES = ['every beat', 'eighths', 'sixteenths'];
/** Passes back and forth, at the least, that make a strum that is kept, and the seconds they must come in, or beats if longer. */
export const PASSES = 3;
export const WINDOW = 2.5;
const WINDOW_BEATS = 4;
/** How much harder a pass from where it began is than one back: down strokes lead. */
export const DOWN = 0.8;
export const UP = 0.56;
/** Seconds a hand may hold still after its last pass and, let go, still keep the strum. */
export const STILL = 1.2;

/**
 * A strum that keeps going by itself: the path a hand strummed along, gone over from end to end and back in time. It
 * plays the wires it crosses, whatever they are now. Passes count from `start`; even ones go from a to b, unless `flip`.
 * a and b are the ends of its path.
 */
export interface Strum extends Kept, Ends {
  path: P[];
  /** A place in KINDS. */
  kind: number;
  /** A place in RATES. */
  rate: number;
  /** Passes let go of, counting from its start. */
  count: number;
  flip: number;
  /** How it went before its pace last changed, until the new one begins. */
  was?: { start: number; beats: number; flip: number };
}

/**
 * Where a hand's path turned back: each pass, as the first and last of its dots. A turn is where the way it goes, over
 * `least` units either side, reverses; a path that only bends, however far, is one pass.
 */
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

const crosses = (w: Ends, a: { x: number; y: number }, b: { x: number; y: number }) => crossing(w, a.x, a.y, b.x, b.y) !== undefined;

/**
 * Whether a hand that strummed back and forth, and has just let go, made a strum to keep: at least PASSES passes over the
 * wires, turning back each time, in the last WINDOW seconds. If so, the path of the pass that went over most of them, as
 * the hand went it, turned to go the way the hand first went, and the pace nearest theirs.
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
  // The pass that went over most wires, or the longest of those, as the hand went, turned to go the way it first did.
  const passes = used.map((p, i) => {
    const dots = trail.slice(p.from, p.to + 1);
    const path = tidy(i % 2 ? dots.reverse() : dots);
    return { path, over: across({ path }, wires).length, long: lengths(path).at(-1)! };
  });
  const best = passes.reduce((a, b) => (b.over > a.over || (b.over === a.over && b.long > a.long) ? b : a));
  if (!best.over) return undefined;
  const each = (trail[used.at(-1)!.to].t - trail[used[0].from].t) / used.length;
  return { path: best.path, ...endsOf(best.path), rate: paceOf(beatSeconds / Math.max(each, 1e-3)) };
}

/** The ends of a path, as a and b. */
export const endsOf = (path: P[]): Ends => ({ ax: path[0].x, ay: path[0].y, bx: path.at(-1)!.x, by: path.at(-1)!.y });
/** How far along a path each of its points is. */
export function lengths(path: P[]) {
  const out = [0];
  for (let i = 1; i < path.length; i++) out.push(out[i - 1] + Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y));
  return out;
}
/** The shape a hand made, without its jitter: points no nearer than a few units, and at most POINTS of them. */
export function tidy(dots: P[], least = 5) {
  const out: P[] = [{ x: dots[0].x, y: dots[0].y }];
  for (const d of dots.slice(1, -1)) if (Math.hypot(d.x - out.at(-1)!.x, d.y - out.at(-1)!.y) >= least) out.push({ x: d.x, y: d.y });
  const last = dots.at(-1)!;
  if (dots.length > 1) out.push({ x: last.x, y: last.y });
  if (out.length <= POINTS) return out;
  return Array.from({ length: POINTS }, (_, i) => out[Math.round((i * (out.length - 1)) / (POINTS - 1))]);
}
/** A path's points: its own, or a line's two ends. */
const pointsOf = (s: { path: P[] } | Ends): P[] => ('path' in s ? s.path : [{ x: s.ax, y: s.ay }, { x: s.bx, y: s.by }]);
/** Where two segments meet, as how far along each, or nothing if they are parallel. */
function meet(a: P, b: P, c: P, d: P) {
  const [ux, uy, vx, vy] = [b.x - a.x, b.y - a.y, d.x - c.x, d.y - c.y];
  const den = ux * vy - uy * vx;
  if (Math.abs(den) < 1e-9) return undefined;
  const [wx, wy] = [c.x - a.x, c.y - a.y];
  return { s: (wx * vy - wy * vx) / den, t: (wx * uy - wy * ux) / den };
}
/** How far a point is from a path. */
export function farFrom(s: { path: P[] } | Ends, x: number, y: number) {
  const path = pointsOf(s);
  let least = Infinity;
  for (let i = 1; i < path.length; i++) least = Math.min(least, nearest({ ax: path[i - 1].x, ay: path[i - 1].y, bx: path[i].x, by: path[i].y }, x, y).far);
  return least;
}

/** The place in RATES nearest so many passes a beat. */
export const paceOf = (perBeat: number) =>
  RATES.reduce((best, r, i) => (Math.abs(Math.log2(perBeat * r)) < Math.abs(Math.log2(perBeat * RATES[best])) ? i : best), 0);

/** The wires a strum crosses, the first time it does, with where along it (`u`, from a, 0..1) and where along each wire (`t`). */
export function across<W extends Ends>(s: { path: P[] } | Ends, wires: W[]) {
  const path = pointsOf(s);
  const at = lengths(path);
  const total = at.at(-1)! || 1;
  const out: { wire: W; u: number; t: number }[] = [];
  for (const w of wires) {
    const [wa, wb] = [{ x: w.ax, y: w.ay }, { x: w.bx, y: w.by }];
    for (let i = 1; i < path.length; i++) {
      const m = meet(wa, wb, path[i - 1], path[i]);
      // Not on the posts themselves.
      if (!m || m.s <= 0.01 || m.s >= 0.99 || m.t < 0 || m.t > 1) continue;
      out.push({ wire: w, u: (at[i - 1] + (at[i] - at[i - 1]) * m.t) / total, t: m.s });
      break;
    }
  }
  return out.sort((a, b) => a.u - b.u);
}

/** Seconds a pass takes to go over all the wires it crosses: a real strum's spread, never more than a part of the pass. */
export const spreadOf = (wires: number, passSeconds: number) => Math.min(0.012 + 0.009 * Math.max(0, wires - 1), 0.05, passSeconds * 0.35);

/**
 * When in a pass each wire is struck, in seconds from its start, and how hard: in order from the end it starts at, evenly
 * over the spread by where each lies, and harder going down than coming back up.
 */
export function strokes<W extends Ends>(hit: { wire: W; u: number; t: number }[], down: boolean, passSeconds: number, force = 1) {
  if (!hit.length) return [];
  const [u0, u1] = [hit[0].u, hit.at(-1)!.u];
  const spread = spreadOf(hit.length, passSeconds);
  return hit.map(({ wire, u, t }) => ({ wire, t, delay: u1 > u0 ? (spread * (down ? u - u0 : u1 - u)) / (u1 - u0) : 0, force: force * (down ? DOWN : UP) }));
}

export class Strums {
  readonly list: Strum[] = [];
  constructor(private readonly tempo: Tempo) {}

  /** Begins one on the next step of its pace, along the path given. */
  add(path: P[], rate: number, kind: number, beat: number, slot: number) {
    const beats = RATES[rate];
    const s: Strum = { path, ...endsOf(path), slot, kind, rate, flip: 0, start: Math.ceil(beat / beats - 1e-9) * beats, beats, count: 0, mute: false, solo: false };
    this.list.push(s);
    return s;
  }
  remove(s: Strum) {
    const at = this.list.indexOf(s);
    if (at >= 0) this.list.splice(at, 1);
  }
  /** The beat its next pass comes on. */
  next(s: Strum) {
    return s.start + s.count * s.beats;
  }
  /** Goes on at another pace from the next step of it that has not been sent, going the way it would have gone next. */
  pace(s: Strum, rate: number, beat: number) {
    const at = Math.max(this.next(s), beat);
    s.was = { start: s.start, beats: s.beats, flip: s.flip };
    s.flip = (s.count + s.flip) % 2;
    s.rate = rate;
    s.beats = RATES[rate];
    s.start = Math.ceil(at / s.beats - 1e-9) * s.beats;
    s.count = 0;
  }
  /** Skips the passes that should have come before this beat, while nobody was here to hear them. */
  skip(beat: number) {
    for (const s of this.list) {
      const ahead = Math.max(0, Math.ceil((s.start - beat) / s.beats));
      s.flip = (s.flip + ahead) % 2;
      s.start -= ahead * s.beats;
      s.count = Math.max(0, Math.ceil((beat - s.start) / s.beats));
      s.was = undefined;
    }
  }
  /** Calls back for every pass due by this time, with its beat and whether it goes from a to b. */
  due(until: number, pass: (s: Strum, beat: number, down: boolean) => void) {
    for (const s of this.list)
      for (; this.tempo.timeAt(this.next(s)) <= until; s.count++) pass(s, this.next(s), (s.count + s.flip) % 2 === 0);
  }
  /** Where it is at a beat: the beat the pass it is in began, how far through that it is, and which way it goes. Before it begins, it waits at its start. */
  at(s: Strum, beat: number) {
    const go = beat < s.start && s.was ? s.was : s;
    const k = Math.floor((beat - go.start) / go.beats);
    if (k < 0) return { begun: -Infinity, through: 0, down: s.flip === 0, beats: s.beats };
    return { begun: go.start + k * go.beats, through: (beat - go.start) / go.beats - k, down: (k + go.flip) % 2 === 0, beats: go.beats };
  }
}
