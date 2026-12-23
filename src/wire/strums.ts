import type { Tempo } from '../tempo';
import type { Kept } from '../timeline';
import { crossing } from './wires';

type Ends = { ax: number; ay: number; bx: number; by: number };
/** A point a hand passed through, in stage units, and when, in seconds. */
export type Dot = { x: number; y: number; t: number };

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
 * A strum that keeps going by itself: a line across the wires, gone over from end to end and back in time. It plays the
 * wires it crosses, whatever they are now. Passes count from `start`; even ones go from a to b, unless `flip`.
 */
export interface Strum extends Kept, Ends {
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

const crosses = (w: Ends, a: { x: number; y: number }, b: { x: number; y: number }) => crossing(w, a.x, a.y, b.x, b.y) !== undefined;

/**
 * Whether a hand that strummed back and forth, and has just let go, made a strum to keep: at least PASSES passes over the
 * wires, turning back each time, in the last WINDOW seconds. If so, the straight line they went along, from the end the
 * hand started from, and the pace nearest theirs.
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
  const each = (trail[used.at(-1)!.to].t - trail[used[0].from].t) / used.length;
  return { ...line, rate: paceOf(beatSeconds / Math.max(each, 1e-3)) };
}

/** The place in RATES nearest so many passes a beat. */
export const paceOf = (perBeat: number) =>
  RATES.reduce((best, r, i) => (Math.abs(Math.log2(perBeat * r)) < Math.abs(Math.log2(perBeat * RATES[best])) ? i : best), 0);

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

  /** Begins one on the next step of its pace, in the place given. */
  add(line: Ends, rate: number, kind: number, beat: number, slot: number) {
    const beats = RATES[rate];
    const s: Strum = { ...line, slot, kind, rate, flip: 0, start: Math.ceil(beat / beats - 1e-9) * beats, beats, count: 0, mute: false, solo: false };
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
