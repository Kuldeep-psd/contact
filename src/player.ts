import type { Field, Tuft } from './grass/field';
import type { Touch } from './grass/sway';
import { crossed } from './grass/trails';
import type { SynthEvent } from './synth/engine';

interface Place {
  x: number;
  y: number;
}

interface Held extends Place {
  id: number;
  pitch: number;
  vx: number;
  vy: number;
  stir: number;
  tuft: Tuft;
  moved: number;
  /** Semitones added so that a press lands in tune. Fades with distance from there, so vibrato stays centred. */
  nudge: number;
  from: Place;
  /** Sounding only because the pedal is down. */
  let: boolean;
}

interface Hover extends Place {
  vx: number;
  vy: number;
  t: number;
  tuft: Tuft | null;
  /** Where and when the last note was brushed. */
  from: Place;
  plucked: number;
}

/** A gust thrown from the hand, running over the field until it dies down. */
interface Throw extends Place {
  vx: number;
  vy: number;
  force: number;
  tuft: Tuft | null;
}

export interface PlayerHost {
  send(e: SynthEvent): void;
  /** A note began or was let go at a place, with strength 0..1. */
  onNote(p: Place, strength: number): void;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
/** Above this speed (tufts per second) a brush is a strum at any snap, and only the in-tune heart of each tuft sounds. */
const STRUM_SPEED = 0.8;
/** A hand must leave faster than this (tufts per second) to throw a gust. */
const THROW_SPEED = 8;

/** Turns hands, keys and MIDI into notes. Knows nothing about the page, so it can be tested on its own. */
export class Player {
  slide: 'glide' | 'strum' = 'glide';
  pedal = false;
  /** Pitch most recently played, for the readout. */
  pitch: number | null = null;
  private readonly held = new Map<string, Held>();
  private readonly thrown: Throw[] = [];
  private hover: Hover | null = null;
  private next = 1;
  private lastPlayed = -10;

  constructor(public field: Field, private readonly host: PlayerHost) {}

  get notes() {
    return [...this.held.values()].map(({ pitch, x, y }) => ({ pitch, x, y })).sort((a, b) => a.pitch - b.pitch);
  }

  activity(now: number) {
    return [...this.held.values()].some((h) => !h.let) || now - this.lastPlayed < 0.8 ? 1 : 0;
  }

  /** What is touching the grass right now, for the picture. */
  touches(now: number): Touch[] {
    const out: Touch[] = [...this.held.values()].filter((h) => !h.let).map(({ x, y, vx, vy }) => ({ x, y, vx, vy, held: true, wake: 1 }));
    for (const { x, y, vx, vy } of this.thrown) out.push({ x, y, vx, vy, held: false, wake: 0.6 });
    if (this.hover && now - this.hover.t < 0.12) out.push({ ...this.hover, held: false, wake: 0.35 });
    return out;
  }

  /** Tufts per second. */
  private speed(v: { vx: number; vy: number }) {
    return Math.hypot(v.vx * this.field.o.across, v.vy * this.field.o.rows);
  }

  /** Starts a held note. `key` names the finger or key holding it. */
  down(key: string, pitch: number, vel: number, p: Place, now: number, timbre = 0.3 + 0.3 * vel) {
    this.up(key);
    const id = this.next++;
    const { x, y } = p;
    this.held.set(key, { id, pitch, x, y, vx: 0, vy: 0, stir: 0, tuft: this.field.tuftAt(x, y), moved: now, nudge: 0, from: p, let: false });
    this.host.send({ type: 'on', id, kind: 'hold', pitch, vel: clamp(vel, 0.05, 1), timbre, x, y });
    this.host.onNote(p, vel);
    this.pitch = pitch;
    this.lastPlayed = now;
  }

  up(key: string) {
    const h = this.held.get(key);
    if (!h || h.let) return;
    this.held.delete(key);
    this.host.send({ type: 'off', id: h.id });
    if (this.pedal) this.held.set(`let-${h.id}`, { ...h, let: true });
    else this.host.onNote(h, 0.35);
  }

  setPedal(on: boolean) {
    if (on === this.pedal) return;
    this.pedal = on;
    this.host.send({ type: 'params', values: { pedal: on ? 1 : 0 } });
    if (!on) for (const [k, h] of this.held) if (h.let) this.held.delete(k);
  }

  /** Changes a held note directly: MIDI aftertouch, the mod wheel. */
  shape(key: string, change: { timbre?: number; press?: number }) {
    const h = this.held.get(key);
    if (h) this.host.send({ type: 'set', id: h.id, ...change });
  }

  /** Lets notes go, with their tails: all of them, or those whose key passes. */
  release(which: (key: string) => boolean = () => true) {
    if (which('pedal')) this.setPedal(false);
    for (const k of [...this.held.keys()]) if (which(k)) this.up(k);
    this.hover = null;
  }

  /** Stops dead. */
  silence() {
    this.release();
    this.thrown.length = 0;
    this.host.send({ type: 'panic' });
  }

  press(key: string, p: Place, force: number, now: number) {
    const swing = this.hover && now - this.hover.t < 0.1 ? Math.min(0.3, this.speed(this.hover) * 0.015) : 0;
    this.hover = null;
    // Land in tune, however roughly you aim, and bend from there. With snap at 0, land exactly where you press.
    const raw = this.field.pitchAt(p.x, p.y);
    const nudge = (this.field.tuftAt(p.x, p.y).pitch - raw) * Math.min(1, this.field.o.snap * 2);
    this.down(key, raw + nudge, force ? 0.25 + 0.75 * force : 0.58 + swing, p, now);
    this.held.get(key)!.nudge = nudge;
  }

  drag(key: string, p: Place, force: number, now: number) {
    const h = this.held.get(key);
    if (!h) return;
    const dt = Math.max(0.004, now - h.moved);
    const k = 1 - Math.exp(-dt / 0.012);
    const vx = h.vx + ((p.x - h.x) / dt - h.vx) * k;
    const vy = h.vy + ((p.y - h.y) / dt - h.vy) * k;
    if (this.slide === 'strum') {
      const hits = crossed(this.field, h, p, h.tuft);
      if (hits.length) {
        const last = hits.pop()!.tuft;
        const vel = 0.35 + Math.min(0.45, this.speed({ vx, vy }) * 0.025);
        for (const { tuft } of hits) this.pluck(tuft, tuft.pitch, vel, 0, now);
        this.down(key, last.pitch, vel, last, now);
        Object.assign(this.held.get(key)!, { ...p, vx, vy });
        return;
      }
      Object.assign(h, { ...p, vx, vy, moved: now });
      if (force) this.host.send({ type: 'set', id: h.id, press: force });
      return;
    }
    // Working the grass back and forth digs in, as pressing harder would.
    h.stir += (Math.min(1, this.speed({ vx, vy }) / 7) - h.stir) * 0.12;
    const tuft = this.field.tuftAt(p.x, p.y);
    if (tuft !== h.tuft) this.host.onNote(tuft, 0.5);
    Object.assign(h, { ...p, vx, vy, tuft, moved: now, pitch: this.field.pitchAt(p.x, p.y) + h.nudge * Math.exp(-this.field.distance(h.from, p) / 0.35) });
    this.pitch = h.pitch;
    this.lastPlayed = now;
    this.host.send({ type: 'set', id: h.id, pitch: h.pitch, press: Math.max(force, h.stir), x: p.x, y: p.y });
  }

  /** The hand lifts. If it was moving, what it was carrying flies on as a gust. */
  lift(key: string, now: number) {
    const h = this.held.get(key);
    if (!h) return;
    const speed = now - h.moved < 0.035 ? this.speed(h) : 0;
    this.up(key);
    if (speed < THROW_SPEED || this.thrown.length >= 4) return;
    const top = Math.min(1, 26 / speed);
    this.thrown.push({ x: h.x, y: h.y, vx: h.vx * top, vy: h.vy * top, force: Math.min(0.7, 0.3 + speed * 0.014), tuft: h.tuft });
  }

  /** Moves thrown gusts on and lets worked grass calm down. Call once a frame. */
  step(dt: number, now: number) {
    for (const h of this.held.values()) {
      if (now - h.moved < 0.05) continue;
      h.vx *= Math.exp(-dt / 0.1);
      h.vy *= Math.exp(-dt / 0.1);
      if (h.stir < 0.004) continue;
      h.stir *= Math.exp(-dt / 0.35);
      this.host.send({ type: 'set', id: h.id, press: h.stir });
    }
    for (let i = this.thrown.length - 1; i >= 0; i--) {
      const g = this.thrown[i];
      const to = { x: g.x + g.vx * dt, y: g.y + g.vy * dt };
      for (const { tuft, along } of crossed(this.field, g, to, g.tuft)) {
        g.tuft = tuft;
        this.pluck(tuft, tuft.pitch, g.force, along * dt, now);
      }
      Object.assign(g, to);
      const drag = Math.exp(-dt / 0.75);
      g.vx *= drag;
      g.vy *= drag;
      g.force *= Math.exp(-dt / 1.1);
      if (this.speed(g) < 1.2 || g.x < 0 || g.x > 1 || g.y < 0 || g.y > 1) this.thrown.splice(i, 1);
    }
  }

  /** A hand passing over without pressing. */
  brush(p: Place, now: number) {
    const h = this.hover;
    if (!h || now - h.t > 0.25) {
      // After a rest, the last note played is still the last. Coming in fresh, a clump counts as played only if you are on it.
      const t = this.field.tuftAt(p.x, p.y);
      const tuft = h ? h.tuft : this.field.distance(t, p) < 0.44 ? t : null;
      this.hover = { ...p, vx: 0, vy: 0, t: now, tuft, from: p, plucked: -1 };
      return;
    }
    const dt = Math.max(0.001, now - h.t);
    const k = Math.min(1, dt / 0.025);
    h.vx += ((p.x - h.x) / dt - h.vx) * k;
    h.vy += ((p.y - h.y) / dt - h.vy) * k;
    const speed = this.speed(h);
    const hits = crossed(this.field, h, p, h.tuft);
    const moved = this.field.distance(h, p);
    Object.assign(h, { ...p, t: now });
    if (moved > 0.01) this.host.send({ type: 'rustle', x: p.x, energy: Math.min(0.4, 0.25 * moved + 0.006 * speed) });

    const vel = 0.13 + 0.55 * Math.min(1, speed / 28) ** 0.8;
    if (speed < STRUM_SPEED && this.field.o.snap < 0.5) {
      // With little snap, moving slowly finds every step between the notes.
      if (this.field.distance(h.from, p) > 0.3 && now - h.plucked > 0.12) {
        h.from = p;
        h.plucked = now;
        h.tuft = this.field.tuftAt(p.x, p.y);
        this.pluck(p, this.field.pitchAt(p.x, p.y), vel, 0, now);
      }
      return;
    }
    // A strum can cross several tufts between two mouse reports; spread them over the time it took.
    const skip = Math.ceil(hits.length / 6);
    hits.forEach(({ tuft, along }, i) => {
      h.tuft = tuft;
      h.from = p;
      h.plucked = now;
      if (i % skip === 0) this.pluck(tuft, tuft.pitch, vel, along * Math.min(dt, 0.03), now);
    });
  }

  pluck(p: Place, pitch: number, vel: number, delay: number, now: number) {
    this.lastPlayed = now;
    this.pitch = pitch;
    this.host.send({ type: 'on', id: this.next++, kind: 'pluck', pitch, vel, timbre: 0.28 + 0.4 * vel, x: p.x, y: p.y, at: delay > 0.002 ? now + delay : undefined });
    this.host.onNote(p, vel);
  }

  leave() {
    this.hover = null;
  }
}
