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
/** Beats round of a sweep kept just as it went: the shortest that holds it. It starts on the nearest eighth. */
export const SWEEPS = [2, 4, 8, MOST_BEATS];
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

/** The straight line a hand mostly went along, from the end it started from. */
function lineOf(dots: Dot[]) {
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
  const line = { ax: mx + ux * lo, ay: my + uy * lo, bx: mx + ux * hi, by: my + uy * hi };
  // Down is away from where the hand came down.
  if (Math.abs(on(dots[0]) - lo) > Math.abs(on(dots[0]) - hi)) return { ax: line.bx, ay: line.by, bx: line.ax, by: line.ay };
  return line;
}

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
  const line = lineOf(dots);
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

/**
 * A sweep over the wires, one way or any way, kept just as it went, from the first wire it crossed to the last. Nothing if it
 * crossed none, or held still before it was let go.
 */
export function swept(trail: Dot[], wires: Ends[], beatOf: (t: number) => number, now = trail.at(-1)?.t ?? 0) {
  if (!trail.length || now - trail.at(-1)!.t > STILL) return undefined;
  const hits = trail.flatMap((d, i) => (i && wires.some((w) => crosses(w, trail[i - 1], d)) ? [i] : []));
  if (!hits.length) return undefined;
  const dots = trail.slice(hits[0] - 1, hits.at(-1)! + 1);
  const first = onset(dots, wires);
  if (first === undefined) return undefined;
  const from = beatOf(first);
  const span = beatOf(dots.at(-1)!.t) - from;
  const beats = SWEEPS.find((n) => n > span) ?? MOST_BEATS;
  // Nobody could tell a slow hand's every step from every few units.
  let last: Dot | undefined;
  const moves: Move[] = [];
  dots.forEach((d, i) => {
    const b = beatOf(d.t) - from;
    if (b >= beats || (last && i < dots.length - 1 && Math.hypot(d.x - last.x, d.y - last.y) < 4)) return;
    moves.push({ x: d.x, y: d.y, b, ...(!last && { lift: true as const }) });
    last = d;
  });
  return { ...lineOf(trail), start: Math.round(from * 2) / 2, beats, moves };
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
/** Where a ghost's accents fall in a bar of sixteenths: a funk figure, a rock push, the off-beat skank, and driving eighths. */
export const GROOVES = [
  [1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 0],
  [1, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 1, 0, 1, 0],
  [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0],
  [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 1],
];

/** A note the ghost plays: the beat in its two bars, the wire counting up from the lowest, how hard, and how it strikes. */
export type GhostNote = { b: number; i: number; force: number; kind: number };

/**
 * What a ghost plays: notes left to ring; arpeggios cascading over every wire; tremolo over a bass; full strums; a rock riff;
 * a sitar player's alap, jor and jhala; a singer's fingerpicking and gentle strumming.
 */
export const TEXTURES = ['sparse', 'cascade', 'tremolo', 'strum', 'riff', 'alap', 'jor', 'jhala', 'fingers', 'folk'] as const;

/** What a ghost plays, for how much it is playing (0..1), and who it is: 0 a rock guitarist, 1 a singer with an acoustic, 2 a sitar player. */
export function texture(it: number, who = 0, rand = Math.random) {
  const pick = (...xs: number[]) => xs[Math.floor(rand() * xs.length)];
  if (who === 2) return it < 0.35 ? 5 : it < 0.7 ? 6 : 7;
  if (who === 1) return it < 0.3 ? 0 : it < 0.55 ? 8 : pick(8, 9, 9);
  if (it < 0.35) return 1;
  if (it < 0.6) return pick(1, 4, 4);
  if (it < 0.8) return pick(4, 2, 3);
  return pick(3, 3, 4, 2);
}

const clamp1 = (x: number) => Math.min(1, Math.max(0, x));

/**
 * A ghost's two bars over `n` wires, numbered from the lowest note, as a good player's: how much it plays rising or falling
 * from `from` to `to` (0..1), like wind. It is not a hand: it may strike any wire, any time.
 */
export function phrase(n: number, tex: number, from: number, to: number, rand = Math.random, groove = GROOVES[0]): GhostNote[] {
  const out: GhostNote[] = [];
  if (n < 1) return out;
  const it = (b: number) => from + ((to - from) * b) / 8;
  const loud = (b: number) => 0.45 + 0.55 * it(b);
  const hit = (b: number, i: number, force: number, kind = 0) =>
    out.push({ b: Math.max(0, b + 0.01 * (rand() - 0.5)), i: Math.max(0, Math.min(n - 1, i)), force: clamp1(force * (0.94 + 0.12 * rand())), kind });
  const all = Array.from({ length: n }, (_, i) => i);
  if (tex === 0) {
    // Notes a beat or two apart, anywhere, left to ring; now and then two together.
    for (let b = 0; b < 8; b += [1, 1, 1.5, 2][Math.floor(rand() * 4)]) {
      hit(b, Math.floor(rand() * n), 0.25 + 0.6 * loud(b));
      if (rand() < 0.4) hit(b + 0.03, Math.floor(rand() * n), 0.2 + 0.5 * loud(b));
    }
  } else if (tex === 1) {
    // Rolling up and down over every wire, each left to ring into the next: a wash of the whole chord.
    const up = [...all, ...all.slice(1, -1).reverse()];
    const shapes = [up, up.map((i) => n - 1 - i), all.flatMap((i) => (i + 2 < n ? [i, i + 2] : [i]))];
    const path = shapes[Math.floor(rand() * shapes.length)];
    const step = it(0) > 0.4 ? 0.25 : 0.5;
    let k = Math.floor(rand() * path.length);
    for (let b = 0; b < 8; b += step) hit(b, path[k++ % path.length], loud(b) * (b % 1 === 0 ? 1 : 0.8));
  } else if (tex === 2) {
    // Fast picking on a high wire, swelling, moving every half bar, over the lowest struck on the bar.
    const tops = all.slice(-3).reverse();
    const line = Array.from({ length: 4 }, () => tops[Math.floor(rand() * tops.length)]);
    for (let b = 0; b < 8; b += 0.25) hit(b, line[Math.floor(b / 2)], loud(b) * (b % 1 === 0 ? 1 : 0.82));
    for (const b of [0, 4]) hit(b, 0, loud(b) + 0.1);
    if (n > 3 && it(4) > 0.6) for (const b of [2.5, 6.5]) hit(b, 1, loud(b));
  } else if (tex === 4) {
    // Palm-muted eighths on the two lowest wires, opening into a ringing power chord on the accents; a slide up high to end each bar.
    for (let k = 0; k < 16; k++) {
      const b = k * 0.5;
      if (groove[(k * 2) % 16] === 1) for (const [j, i] of [0, 1, 2].entries()) hit(b + j * 0.012, i, loud(b) + 0.25);
      else for (const [j, i] of [0, 1].entries()) hit(b + j * 0.008, i, loud(b) * 0.9, 1);
      if (it(b) > 0.75 && k % 2 === 1) hit(b + 0.25, 0, loud(b) * 0.75, 1);
    }
    for (const b of [3.5, 7.5]) hit(b, n - 1 - Math.floor(rand() * Math.min(2, n)), loud(b) + 0.1, 3);
  } else if (tex >= 5 && tex <= 7) {
    // A sitar player: the lowest wire the drone, the highest the chikari struck for rhythm, the melody walking between.
    const lo = n > 3 ? 1 : 0;
    const hi = n > 3 ? n - 2 : n - 1;
    const chik = n - 1;
    let m = lo + Math.floor(rand() * (hi - lo + 1));
    const walk = () => (m = Math.max(lo, Math.min(hi, m + [-1, -1, 1, 1, 2, -2, 0][Math.floor(rand() * 7)])));
    hit(0, 0, loud(0) * 0.7);
    if (tex === 5) {
      // Alap: free and slow, each note leaned into from below, now and then shaken.
      for (let b = 0.5 + rand(); b < 7.5; b += 1 + 1.5 * rand()) {
        hit(b, walk(), 0.3 + 0.35 * loud(b), rand() < 0.45 ? 3 : 0);
        if (rand() < 0.3) hit(b + 0.25, m, 0.25 + 0.25 * loud(b));
      }
    } else if (tex === 6) {
      // Jor: a steady pulse, the melody on the beat, the chikari between.
      for (let b = 0; b < 8; b += 0.5) {
        if (b % 1 === 0) hit(b + 0.01, b % 2 === 0 || rand() < 0.5 ? walk() : m, loud(b) * 0.9, rand() < 0.2 ? 3 : 0);
        else hit(b, chik, loud(b) * 0.45);
      }
      hit(4, 0, loud(4) * 0.6);
    } else {
      // Jhala: the melody on each beat and the chikari ringing fast between; then a tihai, a figure three times, landing on the one.
      for (let b = 0; b < 5; b += 0.25) hit(b + 0.01, b % 1 === 0 ? walk() : chik, b % 1 === 0 ? loud(b) + 0.15 : loud(b) * 0.55);
      const top = Math.max(lo, Math.min(hi, m + 1));
      const figure = [top, Math.max(lo, top - 1), Math.max(lo, top - 2)];
      for (let r = 0; r < 3; r++) figure.forEach((i, j) => hit(5 + r + j * 0.25, i, loud(5 + r) + 0.1 * r));
    }
  } else if (tex === 8) {
    // Fingerpicking: the thumb walking between two bass wires on the beats, fingers on the treble between, pinched on the one.
    const bass = [0, Math.min(2, n - 1)];
    const treble = all.slice(Math.max(0, n - 3));
    for (let b = 0; b < 8; b++) {
      hit(b, bass[b % 2], 0.25 + 0.4 * loud(b));
      if (b % 4 === 0) hit(b + 0.01, n - 1, 0.25 + 0.3 * loud(b));
      hit(b + 0.5, treble[(b * 2 + 1) % treble.length], 0.2 + 0.3 * loud(b));
      if (it(b) > 0.42 && b % 2 === 1) hit(b + 0.75, treble[b % treble.length], 0.18 + 0.25 * loud(b));
    }
  } else if (tex === 9) {
    // A singer's strum: down, down-up, up-down-up, unhurried and soft, the up-strokes catching only the top wires.
    for (let bar = 0; bar < 2; bar++)
      for (const [e, down] of [[0, 1], [2, 1], [3, 0], [5, 0], [6, 1], [7, 0]]) {
        const b = bar * 4 + e * 0.5;
        const wires = down ? all : all.slice(Math.max(0, n - 4)).reverse();
        wires.forEach((i, j) => hit(b + j * 0.03, i, (down ? 0.2 + 0.45 * loud(b) : 0.15 + 0.3 * loud(b)) * (1 - 0.03 * j)));
      }
  } else {
    // Strummed hard over every wire: down on the beats and eighths, up between, accents open and the rest choked.
    for (let k = 0; k < 32; k++) {
      const b = k * 0.25;
      const accent = groove[k % 16] === 1;
      const down = k % 2 === 0;
      let kind = 0;
      let force = loud(b) + 0.2;
      if (!accent) {
        if (it(b) > 0.75) [kind, force] = [k % 4 === 3 ? 2 : 1, loud(b) * 0.85];
        else if (it(b) > 0.5 && down) [kind, force] = [1, loud(b) * 0.8];
        else continue;
      }
      // Up, a hand catches mostly the top wires.
      const wires = down ? all : all.slice(Math.max(0, n - 4)).reverse();
      const roll = kind ? 0.012 : 0.02;
      wires.forEach((i, j) => hit(b + j * roll, i, force * (1 - 0.04 * j), kind));
    }
  }
  return out.sort((a, b) => a.b - b.b);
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
  /**
   * Leaves out what should have sounded before this beat, while nobody was here to hear it. It may be earlier than what
   * was sent last, as until sound runs the beat is only guessed at; less than a beat earlier, that was truly sent ahead.
   */
  skip(beat: number) {
    for (const s of this.list) if (s.done < beat || s.done > beat + 1) s.done = beat;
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
