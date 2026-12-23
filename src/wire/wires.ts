import type { Kept } from '../timeline';
import type { Tuning } from '../tuning';

type Ends = { ax: number; ay: number; bx: number; by: number };
export const lengthOf = (w: Ends) => Math.hypot(w.bx - w.ax, w.by - w.ay);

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

/** How far a point is from a wire, and where along it the nearest point is. */
export function nearest(w: Ends, x: number, y: number) {
  const [dx, dy] = [w.bx - w.ax, w.by - w.ay];
  const t = Math.max(0, Math.min(1, ((x - w.ax) * dx + (y - w.ay) * dy) / (dx * dx + dy * dy || 1)));
  return { t, far: Math.hypot(w.ax + dx * t - x, w.ay + dy * t - y) };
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

// ---- Chords ----

/** A chord's wires as parts of its root's length: root, fifth and octave, a power chord. */
export const PARTS = [1, 2 / 3, 1 / 2];
/** Semitones each is above the root: what those lengths sound. */
export const RISE = PARTS.map((p) => -12 * Math.log2(p));
/** Where along a chord the pick is, and so which of its wires it meets. */
export type Zone = 'chug' | 'chord' | 'two' | 'one';
/** Which wires each zone reaches: 0 is the root, 1 the fifth, 2 the octave. */
export const REACH: Record<Zone, number[]> = { chug: [0, 1, 2], chord: [0, 1, 2], two: [0, 1], one: [0] };

/** Where the chords hang from, in stage units and degrees. */
export interface Layout {
  centre: { x: number; y: number };
  /** The felt's inner and outer radius, and the angles it runs between. */
  felt: [number, number];
  arc: [number, number];
  sockets: number[];
  /** The radius a chord's wires begin at, on its plate. */
  start: number;
  /** Wires apart at the plate, and at the tip of the octave. */
  splay: [number, number];
  /** How far from a chord still counts as over it, and how near the root's tip is its peg. */
  near: number;
  peg: number;
}

/** One chord: three wires from one plate. `length` is its root's, `pitch` its root's note. */
export interface Chord {
  socket: number;
  length: number;
  pitch: number;
}

/** The way a socket's chord runs, the way across it towards its root's side, and where its wires begin. */
export function frame(l: Layout, socket: number) {
  const a = (l.sockets[socket] * Math.PI) / 180;
  const d = { x: Math.cos(a), y: Math.sin(a) };
  const n = { x: -d.y, y: d.x };
  return { d, n, o: { x: l.centre.x + d.x * l.start, y: l.centre.y + d.y * l.start } };
}

/** How far to the side of the chord's middle each wire lies, `s` along it. */
export const aside = (l: Layout, length: number, s: number) => l.splay[0] + ((l.splay[1] - l.splay[0]) * s) / (length / 2);

/** The three wires of a chord of this length, as stage ends: root, fifth, octave. */
export function strands(l: Layout, socket: number, length: number): Ends[] {
  const { d, n, o } = frame(l, socket);
  const rate = (l.splay[1] - l.splay[0]) / (length / 2);
  return PARTS.map((part, k) => {
    const side = 1 - k;
    const [ux, uy] = [d.x + side * rate * n.x, d.y + side * rate * n.y];
    const u = Math.hypot(ux, uy);
    const [ax, ay] = [o.x + side * l.splay[0] * n.x, o.y + side * l.splay[0] * n.y];
    return { ax, ay, bx: ax + (ux / u) * length * part, by: ay + (uy / u) * length * part };
  });
}

/** What is `s` along a chord: its felt, one of its zones, its peg, or past it. */
export function zoneAt(l: Layout, length: number, s: number, felt: number): Zone | 'peg' | undefined {
  if (s < felt) return 'chug';
  if (s < length * PARTS[2]) return 'chord';
  if (s < length * PARTS[1]) return 'two';
  if (s < length - l.peg) return 'one';
  if (s < length + l.peg) return 'peg';
  return undefined;
}

/**
 * The chord a point is over, if any, how far along it, and how far from its wires. Inside the fan there is no gap: a point
 * between two chords is over the nearer, so the pick never falls off while it moves from one to the next.
 */
export function over(l: Layout, chords: Chord[], x: number, y: number) {
  let best: { chord: Chord; s: number; off: number; side: number } | undefined;
  for (const c of chords) {
    const { d, n, o } = frame(l, c.socket);
    const [px, py] = [x - o.x, y - o.y];
    const s = px * d.x + py * d.y;
    const side = px * n.x + py * n.y;
    if (s < -l.near || s > c.length + l.near) continue;
    // The band its wires cover here: the root's side always, the octave's only as far as it reaches.
    const w = aside(l, c.length, Math.max(0, s));
    const top = s < c.length * PARTS[2] ? -w : s < c.length * PARTS[1] ? 0 : w;
    const off = Math.max(0, side - w, top - side, -s, s - c.length);
    if (!best || off < best.off) best = { chord: c, s, off, side };
  }
  if (!best || best.off < l.near) return best;
  const angles = chords.map((c) => l.sockets[c.socket]);
  const a = (Math.atan2(y - l.centre.y, x - l.centre.x) * 180) / Math.PI;
  const inside = a >= Math.min(...angles) && a <= Math.max(...angles);
  // As far as the next chord, which is about this far apart there.
  return inside && best.off < 0.45 * Math.hypot(x - l.centre.x, y - l.centre.y) ? best : undefined;
}

// ---- Strokes ----

/** Strokes a beat at each pace: eighths, sixteenths and tremolo. */
export const PACES = [2, 4, 8];
export const PACE_NAMES = ['Eighths', 'Sixteenths', 'Tremolo'];
export const BAR = 4;
/** How much a palm rests on the wires when they are picked fast. */
export const LIGHT = 0.3;
/** Seconds between one wire of a stroke and the next. */
export const SPREAD = 0.006;

/** One stroke that met the wires, as data: which chord and where, and how it was played. `s` is a part of the chord's length. */
export interface Stroke {
  beat: number;
  socket: number;
  zone: Zone;
  scratch: boolean;
  accent: boolean;
  down: boolean;
  /** Strokes a beat it was played at. */
  per: number;
  s: number;
}

/** Down on the beat and the "and", up between: every second stroke of the grid. */
export const downAt = (k: number) => k % 2 === 0;

/**
 * Plucks a stroke makes: which wires, in order, how hard, and how muted. Downstrokes go root first. Picked fast, the palm
 * rests lightly on the wires so that each stroke is heard as its own rather than one long swell.
 */
export function plucks(st: Pick<Stroke, 'zone' | 'scratch' | 'accent' | 'down'> & { per?: number }, force = 0.62) {
  const wires = REACH[st.zone];
  const order = st.down ? wires : [...wires].reverse();
  const hard = (st.accent ? 1 : force) * (st.down ? 1 : 0.85);
  const mute = st.scratch ? 1 : st.zone === 'chug' ? 0.8 : (st.per ?? 2) >= 4 ? LIGHT : 0;
  return order.map((wire, i) => ({ wire, delay: i * SPREAD, force: hard, mute }));
}

/**
 * What the pedal keeps, pressed at `beat` after these strokes: whole bars, from the first stroke after the last full bar of
 * silence, up to the last bar played in. If that is the bar it is pressed in, it is played through first; otherwise the
 * loop starts at once. One, two or four bars: of three the last two are kept, and of more than four the last four, so a
 * loop never has a bar in it that nothing was played in at its ends. `to` is the bar line it ends on, which may be to come.
 */
export function keeping(strokes: { beat: number }[], beat: number) {
  const before = strokes.filter((s) => s.beat <= beat + 1e-9);
  if (!before.length) return undefined;
  const bars = new Set(before.map((s) => Math.floor(s.beat / BAR + 1e-9)));
  let last = Math.floor(beat / BAR + 1e-9);
  while (!bars.has(last)) last--;
  let from = last;
  while (bars.has(from - 1)) from--;
  return fit(from, last + 1);
}
/** Bars from..to as one, two or four of them: the last ones. */
const fit = (from: number, to: number) => ({ from: Math.max(from, to - (to - from >= 4 ? 4 : to - from === 3 ? 2 : to - from)), to });

/** The bars from..to cut down to those the strokes are in, as one, two or four whole bars, for when a hand let go early. */
export function trim(strokes: { beat: number }[], from: number, to: number) {
  const bars = strokes.map((s) => Math.floor(s.beat / BAR + 1e-9)).filter((b) => b >= from && b < to);
  if (!bars.length) return undefined;
  return fit(Math.min(...bars), Math.max(...bars) + 1);
}

/** A loop the pedal kept: its strokes, from `start`, come round every `beats`, played from `begin` on. */
export interface Loop extends Kept {
  strokes: Stroke[];
  begin: number;
}

/** The strokes of a loop that fall after beat `from` and up to `to`, at the beats they play on. */
export function due(loop: Pick<Loop, 'start' | 'beats' | 'begin' | 'strokes'>, from: number, to: number) {
  const out: Stroke[] = [];
  const low = Math.max(from, loop.begin - 1e-9);
  if (to <= low) return out;
  for (let k = Math.floor((low - loop.start) / loop.beats); loop.start + k * loop.beats <= to; k++)
    for (const s of loop.strokes) {
      const beat = loop.start + k * loop.beats + (s.beat - loop.start);
      if (beat > low && beat <= to) out.push({ ...s, beat });
    }
  return out.sort((a, b) => a.beat - b.beat);
}

/** Where in its round a loop is at a beat, as a beat of its own first time round. */
export const within = (loop: Pick<Loop, 'start' | 'beats'>, beat: number) => loop.start + ((((beat - loop.start) % loop.beats) + loop.beats) % loop.beats);
