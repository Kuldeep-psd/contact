import { SOURCES, type SynthEvent } from '../synth/engine';
import type { Tempo } from '../tempo';
import type { Kept } from '../timeline';
import type { Field, Tuft } from './field';

export interface Point {
  x: number;
  y: number;
  /** Seconds since the trail was begun. */
  t: number;
}

export interface Trail extends Kept {
  /** 0 to 7. Its number, colour and place in the sound, kept for as long as the trail lasts. */
  slot: number;
  points: Point[];
  beats: number;
  /** The beat the first pass began on, and the beat scheduled up to. */
  start: number;
  done: number;
  /** Which stretch of the line the playhead is on. */
  seg: number;
  /** Seconds the note it was begun with was held before the hand set off. */
  held: number;
  /** `long` is how many beats a note is held for; without it, it is plucked. */
  notes: { tuft: Tuft; beat: number; vel: number; long?: number }[];
}

const MOST = SOURCES - 2;
/** A press shorter than this, in seconds, is a tap: a trail plucks it, and it leaves no trail of its own. */
const TAP = 0.4;
/** More notes than any hand could draw into a loop. */
const DENSEST = 2000;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Every tuft whose heart a path passes over, in order. */
export function crossed(field: Field, a: { x: number; y: number }, b: { x: number; y: number }, last: Tuft | null) {
  const steps = Math.max(1, Math.ceil(field.distance(a, b) / 0.12));
  const out: { tuft: Tuft; along: number }[] = [];
  for (let i = 1; i <= steps; i++) {
    const along = i / steps;
    const p = { x: a.x + (b.x - a.x) * along, y: a.y + (b.y - a.y) * along };
    const tuft = field.tuftAt(p.x, p.y);
    if (tuft !== last && field.over(tuft, p)) {
      out.push({ tuft, along });
      last = tuft;
    }
  }
  return out;
}

/** Lines drawn through the grass that keep playing. Each loops over a whole number of beats, so they stay together. */
export class Trails {
  readonly list: Trail[] = [];
  onChange: () => void = () => {};
  private id = 2e6;

  constructor(private field: Field, private readonly tempo: Tempo, private readonly send: (e: SynthEvent) => void) {}

  setField(field: Field) {
    this.field = field;
    this.list.forEach((t) => this.score(t));
  }

  /** Keeps a note that was held in one place. It comes round on the next whole beat after you let go. */
  hold(p: { x: number; y: number }, now: number, held: number) {
    const beat = 60 / this.tempo.bpm;
    const seconds = Math.min(32, Math.max(2, Math.ceil(held / beat - 0.1))) * beat;
    return this.add([{ ...p, t: 0 }, { ...p, t: seconds }], now, Math.min(held, seconds));
  }

  /** Keeps a drawn line, or returns null if it was too short to be one. */
  add(points: Point[], now: number, held = 0): Trail | null {
    if (points.length < 2) return null;
    const seconds = points[points.length - 1].t;
    const beats = Math.min(32, Math.max(2, Math.round((seconds * this.tempo.bpm) / 60)));
    const trail: Trail = { slot: 0, mute: false, solo: false, points, beats, start: 0, done: 0, seg: 1, held, notes: [] };
    this.score(trail);
    if (trail.notes.length < 2 && held <= TAP) return null;
    // Passes line up on one shared beat, however late the line was finished.
    trail.start = trail.done = Math.ceil(this.tempo.beatAt(now + 0.06));
    if (this.list.length === MOST) this.send({ type: 'drop', source: 2 + this.list.shift()!.slot });
    while (this.list.some((t) => t.slot === trail.slot)) trail.slot++;
    this.list.push(trail);
    this.onChange();
    return trail;
  }

  /** Puts back one that was saved, at the same place in its loop. */
  put(saved: Pick<Trail, 'slot' | 'mute' | 'solo' | 'points' | 'beats' | 'start' | 'held'>, now: number) {
    const beat = this.tempo.beatAt(now);
    const start = saved.start + Math.floor((beat - saved.start) / saved.beats) * saved.beats;
    const trail: Trail = { ...saved, start, done: beat, seg: 1, notes: [] };
    this.score(trail);
    this.list.push(trail);
    this.onChange();
  }

  private score(t: Trail) {
    const { points } = t;
    const seconds = Math.max(0.05, points[points.length - 1].t);
    const hits: { tuft: Tuft; raw: number; vel: number }[] = [];
    // It begins with the note that was pressed, wherever between the clumps that was.
    let last = this.field.tuftAt(points[0].x, points[0].y);
    hits.push({ tuft: last, raw: 0, vel: 0.5 });
    for (let i = 1; i < points.length && hits.length < DENSEST; i++) {
      const [a, b] = [points[i - 1], points[i]];
      const speed = this.field.distance(a, b) / Math.max(0.005, b.t - a.t);
      for (const { tuft, along } of crossed(this.field, a, b, last)) {
        hits.push({ tuft, raw: ((a.t + (b.t - a.t) * along) / seconds) * t.beats, vel: 0.26 + 0.3 * Math.min(1, speed / 14) });
        last = tuft;
      }
    }
    // The coarsest grid that gives every note a slot of its own, so a fast line never stutters.
    const grid = [4, 8].find((g) => new Set(hits.map((h) => Math.round(h.raw * g))).size === hits.length) ?? 16;
    // Mostly the grid's timing, with a little of yours left in so it breathes.
    t.notes = hits.map(({ tuft, raw, vel }) => ({ tuft, vel, beat: Math.min(t.beats - 0.02, Math.max(0, raw + (Math.round(raw * grid) / grid - raw) * 0.85)) }));
    if (t.held > TAP) t.notes[0].long = (t.held / seconds) * t.beats;
  }

  /** The trail passing close to a place. */
  at(p: { x: number; y: number }) {
    return this.list.find((t) => t.points.some((q) => this.field.distance(p, q) < 0.4));
  }

  /** Slides a trail over the field, onto other notes, keeping all of it inside. */
  move(t: Trail, dx: number, dy: number) {
    const xs = t.points.map((p) => p.x);
    const ys = t.points.map((p) => p.y);
    dx = Math.max(-Math.min(...xs), Math.min(1 - Math.max(...xs), dx));
    dy = Math.max(-Math.min(...ys), Math.min(1 - Math.max(...ys), dy));
    for (const p of t.points) {
      p.x = clamp01(p.x + dx);
      p.y = clamp01(p.y + dy);
    }
    this.score(t);
    this.onChange();
  }

  remove(t: Trail) {
    const i = this.list.indexOf(t);
    if (i < 0) return;
    this.list.splice(i, 1);
    this.send({ type: 'drop', source: 2 + t.slot });
    this.onChange();
  }

  clear() {
    this.list.length = 0;
    this.onChange();
  }

  /** Where each trail's playhead is, for the picture. */
  heads(now: number) {
    const beat = this.tempo.beatAt(now);
    return this.list.flatMap((t) => {
      if (beat < t.start) return [];
      const into = (beat - t.start) % t.beats;
      const { points } = t;
      const at = (into / t.beats) * points[points.length - 1].t;
      if (t.seg >= points.length || points[t.seg - 1].t > at) t.seg = 1;
      while (t.seg < points.length - 1 && points[t.seg].t < at) t.seg++;
      const [a, b] = [points[t.seg - 1], points[t.seg]];
      const dt = Math.max(0.02, b.t - a.t);
      const f = (at - a.t) / dt;
      return [{ slot: t.slot, x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, vx: (b.x - a.x) / dt, vy: (b.y - a.y) / dt }];
    });
  }

  tick(now: number, until: number) {
    const { tempo } = this;
    const end = tempo.beatAt(until);
    for (const t of this.list) {
      // Anything that should already have sounded is dropped: late notes in a bunch are worse than a gap.
      const from = Math.max(t.done, tempo.beatAt(now));
      for (let pass = t.start + Math.floor((from - t.start) / t.beats) * t.beats; pass < end; pass += t.beats)
        for (const n of t.notes) {
          const beat = pass + n.beat;
          if (beat < from || beat >= end) continue;
          const { x, y, pitch } = n.tuft;
          const id = this.id++;
          this.send({ type: 'on', id, source: 2 + t.slot, kind: n.long ? 'hold' : 'pluck', pitch, vel: n.vel, timbre: 0.36, x, y, at: tempo.timeAt(beat) });
          if (n.long) this.send({ type: 'off', id, at: tempo.timeAt(beat + n.long) });
        }
      t.done = Math.max(t.done, end);
    }
  }
}
