import type { SynthEvent } from '../synth/engine';
import type { Tempo } from '../tempo';
import type { Field, Tuft } from './field';

export interface Point {
  x: number;
  y: number;
  /** Seconds since the trail was begun. */
  t: number;
}

export interface Trail {
  id: number;
  points: Point[];
  beats: number;
  /** The beat the current pass began on, and the next note in it. */
  start: number;
  next: number;
  /** Which stretch of the line the playhead is on. */
  seg: number;
  notes: { tuft: Tuft; beat: number; vel: number }[];
}

const MOST = 8;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Every tuft whose heart a path passes over, in order. */
export function crossed(field: Field, a: { x: number; y: number }, b: { x: number; y: number }, last: Tuft | null) {
  const steps = Math.max(1, Math.ceil(field.distance(a, b) / 0.12));
  const out: { tuft: Tuft; along: number }[] = [];
  for (let i = 1; i <= steps; i++) {
    const along = i / steps;
    const p = { x: a.x + (b.x - a.x) * along, y: a.y + (b.y - a.y) * along };
    const tuft = field.tuftAt(p.x, p.y);
    if (tuft !== last && field.distance(tuft, p) < 0.44) {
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
  private name = 1;

  constructor(private field: Field, private readonly tempo: Tempo, private readonly send: (e: SynthEvent) => void) {}

  setField(field: Field) {
    this.field = field;
    this.list.forEach((t) => this.score(t));
  }

  /** Keeps a drawn line, or returns null if it was too short to be one. */
  add(points: Point[], now: number): Trail | null {
    if (points.length < 2) return null;
    const seconds = points[points.length - 1].t;
    const beats = Math.min(32, Math.max(2, Math.round((seconds * this.tempo.bpm) / 60)));
    const trail: Trail = { id: this.name++, points, beats, start: 0, next: 0, seg: 1, notes: [] };
    this.score(trail);
    if (trail.notes.length < 2) return null;
    // Passes line up on one shared beat, however late the line was finished.
    trail.start = Math.ceil(this.tempo.beatAt(now + 0.06));
    if (this.list.length === MOST) this.list.shift();
    this.list.push(trail);
    this.onChange();
    return trail;
  }

  private score(t: Trail) {
    const { points } = t;
    const seconds = Math.max(0.05, points[points.length - 1].t);
    t.notes = [];
    let last: Tuft | null = null;
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]];
      const speed = this.field.distance(a, b) / Math.max(0.005, b.t - a.t);
      for (const { tuft, along } of crossed(this.field, a, b, last)) {
        // Timing is yours, pulled halfway to the nearest sixteenth.
        const raw = ((a.t + (b.t - a.t) * along) / seconds) * t.beats;
        const beat = raw + (Math.round(raw * 4) / 4 - raw) * 0.5;
        t.notes.push({ tuft, beat: Math.min(t.beats - 0.02, Math.max(0, beat)), vel: 0.26 + 0.3 * Math.min(1, speed / 14) });
        last = tuft;
      }
    }
    t.next = Math.min(t.next, t.notes.length);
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
      const into = beat - t.start;
      if (into < 0 || into > t.beats) return [];
      const { points } = t;
      const at = (into / t.beats) * points[points.length - 1].t;
      if (t.seg >= points.length || points[t.seg - 1].t > at) t.seg = 1;
      while (t.seg < points.length - 1 && points[t.seg].t < at) t.seg++;
      const [a, b] = [points[t.seg - 1], points[t.seg]];
      const dt = Math.max(0.02, b.t - a.t);
      const f = (at - a.t) / dt;
      return [{ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, vx: (b.x - a.x) / dt, vy: (b.y - a.y) / dt }];
    });
  }

  tick(now: number, until: number) {
    const { tempo } = this;
    const beat = tempo.beatAt(now);
    const end = tempo.beatAt(until);
    for (const t of this.list) {
      if (!t.notes.length) continue;
      // After a long pause, go straight to the pass that should be playing.
      if (beat > t.start + 2 * t.beats) {
        t.start += Math.floor((beat - t.start) / t.beats) * t.beats;
        t.next = 0;
      }
      for (;;) {
        if (t.next >= t.notes.length) {
          if (t.start + t.beats > end) break;
          t.start += t.beats;
          t.next = 0;
        }
        const n = t.notes[t.next];
        if (t.start + n.beat > end) break;
        t.next++;
        const at = tempo.timeAt(t.start + n.beat);
        // A note that missed its moment is dropped; late notes in a bunch sound worse than a gap.
        if (at < now - 0.03) continue;
        const { x, y, pitch } = n.tuft;
        this.send({ type: 'on', id: this.id++, kind: 'pluck', pitch, vel: n.vel, timbre: 0.36, x, y, at });
      }
    }
  }
}
