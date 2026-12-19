import { Noise } from '../synth/effects';
import type { SynthEvent } from '../synth/engine';
import type { Tempo } from '../tempo';
import type { Field, Tuft } from './field';
import { gust } from './gust';

interface Slot {
  /** Which of the chord's tufts (or of the held notes) this slot plays. */
  pick: number;
  /** How strong the gust must be there for the slot to sound. */
  needs: number;
}

const STEPS_PER_BAR = 16;
const SWING = 0.56;
/** Loops of 3, 4 and 5 beats, each over its own band of the field, so the pattern takes 60 beats to repeat. */
const LOOPS = [
  { length: 12, from: 0, to: 0.4 },
  { length: 16, from: 0.3, to: 0.75 },
  { length: 20, from: 0.6, to: 1 },
];
const ROOTS = [0, 3, 4, 1];

export interface HeldNote {
  pitch: number;
  x: number;
  y: number;
}

/**
 * Plays the field when nobody does. Gusts cross the field and pluck the tufts they reach, over slow swelling chords.
 * While notes are held it arpeggiates those instead, and it drops back whenever someone is playing.
 */
export class Wind {
  amount = 0.6;
  /** Sixteenths since the shared beat began. */
  private step = -1;
  private id = 1e6;
  private readonly noise = new Noise(2027);
  private readonly loops: Slot[][];
  private swells: number[] = [];
  private presence = 0;
  private last = 0;
  private until = 0;

  constructor(public field: Field, private readonly tempo: Tempo, private readonly send: (e: SynthEvent) => void) {
    this.loops = LOOPS.map((l) => Array.from({ length: l.length }, (_, i) => this.slot(i)));
  }

  private u() {
    return this.noise.next() * 0.5 + 0.5;
  }

  private slot(i: number): Slot {
    const off = i % 4 === 0 ? 0 : i % 2 === 0 ? 0.1 : 0.3;
    return { pick: this.u(), needs: 0.1 + off + 0.5 * this.u() };
  }

  /** The current chord's tufts between two depths of the field, low to high. */
  private chord(from: number, to: number) {
    const { size, climb, tufts } = this.field;
    const root = ROOTS[Math.floor(this.step / (STEPS_PER_BAR * 2)) % ROOTS.length];
    const tones = size > 8 ? [0, 3, 7, 10] : [0, 2, 4];
    const inChord = (t: Tuft) => tones.includes((((t.col + t.row * climb - root) % size) + size) % size);
    return tufts.filter((t) => t.y >= from && t.y <= to && inChord(t)).sort((a, b) => a.pitch - b.pitch);
  }

  /**
   * Schedules everything up to `until` seconds on the audio clock.
   * active: 0..1, how busy the player is. clock: wind time minus audio time.
   */
  tick(now: number, until: number, held: HeldNote[], active: number, clock: number) {
    this.presence += (active - this.presence) * (1 - Math.exp(-Math.max(0, now - this.last) / (active > this.presence ? 0.3 : 6)));
    this.last = now;
    this.until = until;
    // The player's notes are the harmony now; a chord under them would drown them.
    if (held.length && this.swells.length) this.hush();
    const when = (step: number) => this.tempo.timeAt(Math.floor(step / 2) / 2 + (step % 2 ? SWING / 2 : 0));
    // Starting, or after a pause: join in at the next step.
    if (this.step < 0 || when(this.step) < now - 0.03) this.step = Math.max(0, Math.ceil(this.tempo.beatAt(now + 0.02) * 4));
    for (; when(this.step) < until; this.step++) this.play(Math.max(now, when(this.step)), held, clock);
  }

  stop() {
    this.hush();
    this.step = -1;
  }

  /** Lets the chord go, after anything already sent ahead, so a note still waiting to start is ended too. */
  private hush() {
    for (const id of this.swells) this.send({ type: 'off', id, at: this.until });
    this.swells = [];
  }

  private play(at: number, held: HeldNote[], clock: number) {
    const { field } = this;
    const free = 1 - 0.55 * this.presence;
    if (this.step % (STEPS_PER_BAR * 2) === 0) {
      for (const id of this.swells) this.send({ type: 'off', id, at });
      this.swells = [];
      // Held notes are the harmony; a swell under them would argue with it.
      const low = this.chord(0, 1).filter((t) => t.pitch < 70);
      if (!held.length && this.amount > 0.05)
        for (const p of [0.05, 0.45, 0.85]) {
          const tuft = low[Math.floor(p * low.length)];
          if (!tuft) continue;
          const id = this.id++;
          this.send({ type: 'on', id, source: 1, kind: 'swell', pitch: tuft.pitch, vel: (0.2 + 0.25 * this.amount) * free, timbre: 0.12 + 0.2 * this.u(), x: tuft.x, y: tuft.y, at });
          this.swells.push(id);
        }
    }
    LOOPS.forEach((loop, l) => {
      const i = this.step % loop.length;
      const slot = this.loops[l][i];
      let note: HeldNote | undefined;
      if (held.length) {
        const from = held[Math.floor(slot.pick * held.length)];
        const pitch = from.pitch + 12 * l;
        const tuft = field.nearest(pitch, from.x, from.y);
        note = { pitch: pitch > 100 ? from.pitch : pitch, x: tuft.x, y: tuft.y };
      } else {
        const chord = this.chord(loop.from, loop.to);
        note = chord[Math.floor(slot.pick * chord.length)];
      }
      // The same gust that bends the blades decides what sounds.
      const air = note ? gust(note.x, note.y, at + clock) : 0;
      // Over held notes it keeps a steady pulse through the lulls, as an arpeggiator should.
      const g = held.length ? Math.max(0.2, air) * (0.35 + this.amount) * 1.5 : air * (0.35 + this.amount) * free;
      if (note && this.amount > 0.02 && g > slot.needs)
        this.send({
          type: 'on', id: this.id++, source: 1, kind: 'pluck', pitch: note.pitch, vel: Math.min(0.75, 0.14 + 0.5 * g) * (0.85 + 0.3 * this.u()) * free,
          timbre: 0.2 + 0.5 * g, x: note.x, y: note.y, at: at + 0.006 * this.u(),
        });
      if (i === loop.length - 1 && this.u() < 0.5) {
        const j = Math.floor(this.u() * loop.length);
        this.loops[l][j] = this.slot(j);
      }
    });
  }
}
