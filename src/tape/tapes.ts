import { list, num, phase, short, slotted } from '../arrangement';
import { SOURCES } from '../synth/instrument';
import type { Kept } from '../timeline';
import type { Sample } from './samples';

/** A stretch of tape: `beats` long, with what is on a sample from its beat `from`, on from there or, turned round, `back` from there. A piece with no sample is blank. */
export interface Piece {
  beats: number;
  sample: string;
  from: number;
  back?: true;
  /** What was on it, when that could not be kept: a recording or a file, which never go in an arrangement. */
  lost?: string;
}

/** A loop of tape. Its pieces go round in order, and where one meets the next is a splice: so is where the last meets the first. */
export interface Tape extends Kept {
  pieces: Piece[];
}

export const MOST = SOURCES - 2;
/** The shortest and longest a loop can be, in beats. Everything is cut on sixteenths, so it stays on the beat. */
export const LEAST = 1;
export const LONGEST = 16;
export const snap = (beats: number) => Math.round(beats * 4) / 4;
/** The beat of its sample that is `u` beats into a piece. */
const onSample = (p: Piece, u: number) => (p.back ? p.from - u : p.from + u);
const wrap = (u: number, beats: number) => ((u % beats) + beats) % beats;
/** Seconds of fade where two sounds that do not run on are spliced, so it never clicks. */
const FADE = 0.006;

export const length = (t: Tape) => t.pieces.reduce((n, p) => n + p.beats, 0);

/** The new loop: one piece, all of it the same sample. */
export function tape(slot: number, beats: number, sample: string, start: number): Tape {
  return { slot, start, beats, mute: false, solo: false, pieces: [{ beats, sample, from: 0 }] };
}

/** Where each splice is, in beats from the start of the loop. The first is always 0. */
export function splices(t: Tape) {
  const at = [0];
  for (const p of t.pieces.slice(0, -1)) at.push(at.at(-1)! + p.beats);
  return at;
}

/** The piece at a place on the tape, and where it begins. */
export function pieceAt(t: Tape, u: number) {
  u = wrap(u, t.beats);
  let from = 0;
  for (const [index, p] of t.pieces.entries()) {
    if (u < from + p.beats || index === t.pieces.length - 1) return { index, from };
    from += p.beats;
  }
  return { index: 0, from: 0 };
}

/** Cuts the tape at the sixteenth nearest a place. False if there is a splice there already. */
export function cut(t: Tape, u: number) {
  u = wrap(snap(wrap(u, t.beats)), t.beats);
  const { index, from } = pieceAt(t, u);
  const into = snap(u - from);
  const p = t.pieces[index];
  if (into <= 0 || into >= p.beats) return false;
  t.pieces.splice(index, 1, { ...p, beats: into }, { ...p, beats: p.beats - into, from: onSample(p, into) });
  return true;
}

/** Turns a piece round, so that it plays from its end to its start; turned again, it is as it was. */
export function turn(t: Tape, index: number) {
  const { back, ...p } = t.pieces[index];
  t.pieces[index] = { ...p, from: onSample(t.pieces[index], p.beats), ...(!back && { back: true }) };
}

/** Takes a piece out, and the loop is that much shorter. Nothing if it is the only one, or what is left would be too short. */
export function lift(t: Tape, index: number) {
  const p = t.pieces[index];
  if (t.pieces.length < 2 || !p || t.beats - p.beats < LEAST) return undefined;
  t.pieces.splice(index, 1);
  t.beats = length(t);
  return p;
}

/** Splices a piece in at the splice nearest a place. False if the loop would then be too long. */
export function insert(t: Tape, piece: Piece, u: number) {
  if (t.beats + piece.beats > LONGEST) return false;
  const ends = [...splices(t), t.beats];
  const near = (i: number) => Math.abs(ends[i] - wrap(u, t.beats));
  let best = 0;
  for (let i = 1; i < ends.length; i++) if (near(i) < near(best)) best = i;
  t.pieces.splice(best, 0, piece);
  t.beats = length(t);
  return true;
}

/** The pieces of a loop made `beats` long: longer, its last piece runs on; shorter, its end is trimmed off. */
export function resized(pieces: Piece[], beats: number) {
  let left = Math.max(LEAST, Math.min(LONGEST, beats));
  const out: Piece[] = [];
  for (const p of pieces) {
    if (left <= 0) break;
    out.push({ ...p, beats: Math.min(p.beats, left) });
    left -= p.beats;
  }
  if (left > 0) out[out.length - 1].beats += left;
  return out;
}

/** Puts a sample on a piece, from its start. A shorter one comes round again; of a longer one, the tape takes the first part. */
export function lay(t: Tape, index: number, sample: string) {
  Object.assign(t.pieces[index], { sample, from: 0, back: undefined, lost: undefined });
}

/** Whether one piece runs on into the next, as if there were no splice between them. */
function runsOn(a: Piece, b: Piece, s: Sample | undefined) {
  if (a.sample !== b.sample || !s) return a.sample === b.sample;
  if (a.back !== b.back) return false;
  const end = onSample(a, a.beats);
  return s.round ? Math.abs(wrap(end - b.from, s.beats)) < 1e-6 || Math.abs(wrap(end - b.from, s.beats) - s.beats) < 1e-6 : Math.abs(end - b.from) < 1e-6;
}

/** A sample at a beat of it, between its samples, as it comes round. Nothing for blank tape. */
function read(s: Sample | undefined, beat: number) {
  if (!s) return 0;
  const { data } = s;
  const n = data.length;
  const x = wrap(beat, s.beats) * (n / s.beats);
  const i = Math.floor(x);
  const f = x - i;
  const a = data[(i - 1 + n) % n], b = data[i % n], c = data[(i + 1) % n], d = data[(i + 2) % n];
  return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
}

/** What is on the whole loop, as one sound at this tempo. Where it is spliced, the sound before it fades into the one after. */
export function sound(t: Tape, samples: ReadonlyMap<string, Sample>, bpm: number, sr: number) {
  const per = (60 / bpm) * sr;
  const out = new Float32Array(Math.max(1, Math.round(t.beats * per)));
  const fade = Math.round(FADE * sr);
  let at = 0;
  t.pieces.forEach((p, k) => {
    const s = samples.get(p.sample);
    const [a, b] = [Math.round(at * per), Math.round((at + p.beats) * per)];
    for (let i = a; i < b; i++) out[i] = read(s, onSample(p, i / per - at));
    const was = t.pieces[(k - 1 + t.pieces.length) % t.pieces.length];
    const before = samples.get(was.sample);
    if (!runsOn(was, p, s))
      for (let i = a; i < Math.min(b, a + fade); i++) {
        const w = ((i - a) / fade) * (Math.PI / 2);
        out[i] = out[i] * Math.sin(w) + read(before, onSample(was, was.beats + i / per - at)) * Math.cos(w);
      }
    at += p.beats;
  });
  return out;
}

/** How loud it is along the tape, `per` points a beat, 0..1: what is printed on it. */
export function print(data: Float32Array, beats: number, per = 64) {
  const n = Math.max(1, Math.round(beats * per));
  const out = new Float32Array(n);
  const step = data.length / n;
  for (let k = 0; k < n; k++) {
    let sum = 0;
    const [a, b] = [Math.floor(k * step), Math.max(Math.floor(k * step) + 1, Math.floor((k + 1) * step))];
    for (let i = a; i < b; i++) sum += data[i] * data[i];
    out[k] = Math.sqrt(sum / (b - a));
  }
  // Each to its own loudest, so a quiet sound is as easy to read as a loud one; what is near silent stays blank.
  const most = Math.max(...out, 1e-4);
  for (let k = 0; k < n; k++) out[k] = out[k] < 2e-4 ? 0 : (out[k] / most) ** 0.6;
  return out;
}

/** As plain data. What is not one of `known` is not kept, and marked as lost. */
export function kept(tapes: Tape[], known: (name: string) => boolean) {
  return tapes.map(({ slot, mute, solo, start, beats, pieces }) => ({
    slot, mute, solo, start: phase(start, beats),
    pieces: pieces.map(({ beats, sample, from, back, lost }) => (known(sample) ? { beats, sample, from: short(from), ...(back && { back }) } : { beats, sample: '', from: 0, ...((lost || sample) && { lost: lost || sample }) })),
  }));
}

/** Back from plain data, which may come from a file. Samples that are not `known` leave their pieces blank, and lost. */
export function opened(v: unknown, known: (name: string) => boolean): Tape[] {
  const out: Tape[] = [];
  for (const { slot, mute, solo, ...k } of slotted(v)) {
    const pieces: Piece[] = [];
    let beats = 0;
    for (const p of list(k.pieces, 64)) {
      const long = snap(num(p.beats, 0.25, LONGEST));
      if (beats + long > LONGEST) break;
      const sample = typeof p.sample === 'string' ? p.sample : '';
      const lost = typeof p.lost === 'string' ? p.lost.slice(0, 40) : undefined;
      const piece: Piece = known(sample) ? { beats: long, sample, from: short(num(p.from, -1e4, 1e4)), ...(p.back === true && { back: true as const }) } : { beats: long, sample: '', from: 0, lost: lost ?? (sample.slice(0, 40) || undefined) };
      if (!piece.lost) delete piece.lost;
      pieces.push(piece);
      beats += long;
    }
    if (beats < LEAST) continue;
    out.push({ slot, mute, solo, beats, start: num(k.start, 0, beats), pieces });
  }
  return out;
}
