import { Note, Scale } from 'tonal';
import { Noise } from '../synth/effects';

export interface FieldOptions {
  key: string;
  scale: string;
  octave: number;
  /** Tufts from left to right, and rows going away. */
  across: number;
  rows: number;
  /** Scale steps from one row to the next; 0 means a whole octave. */
  climb: number;
  snap: number;
  temperament: 'equal' | 'just';
}

/** A clump of grass standing on one note. x runs left to right and y near to far, both 0..1. */
export interface Tuft {
  x: number;
  y: number;
  col: number;
  row: number;
  pitch: number;
  name: string;
  tonic: boolean;
}

/** Cents added to each step above the key note for pure (5-limit) intervals. */
const JUST = [0, 11.73, 3.91, 15.64, -13.69, -1.96, -9.78, 1.96, 13.69, -15.64, 17.6, -11.73];
const HIGHEST = 108;

/**
 * The playing surface. Going across climbs the scale one note at a time; going away climbs in larger steps, so chords
 * are shapes and every direction is a different line. Between tufts the pitch slides continuously.
 */
export class Field {
  readonly tufts: Tuft[] = [];
  /** Scale notes per octave, and scale steps per row. */
  readonly size: number;
  readonly climb: number;
  private readonly tonic: number;
  private readonly flats: boolean;

  constructor(readonly o: FieldOptions) {
    const names = Scale.get(`${o.key} ${o.scale}`).notes;
    if (!names.length) throw new Error(`Unknown scale: ${o.key} ${o.scale}`);
    this.size = names.length;
    this.climb = o.climb || this.size;
    this.flats = !names.some((n) => n.includes('#'));
    this.tonic = Note.chroma(o.key)!;
    const base = 12 * (o.octave + 1) + this.tonic;
    const rnd = new Noise(11);
    for (let row = 0; row < o.rows; row++)
      for (let col = 0; col < o.across; col++) {
        // Notes above the top of a piano fold back down an octave instead of turning to whistles.
        let i = col + row * this.climb;
        let pitch: number;
        for (;;) {
          pitch = base + ((Note.chroma(names[i % this.size])! - this.tonic + 12) % 12) + 12 * Math.floor(i / this.size);
          if (pitch <= HIGHEST) break;
          i -= this.size;
        }
        this.tufts.push({
          // Grass does not grow on a grid, but stays close enough to one to learn by hand.
          x: (col + 0.5 + 0.1 * rnd.next()) / o.across, y: (row + 0.5 + 0.1 * rnd.next()) / o.rows,
          col, row, pitch: this.tune(pitch), name: names[i % this.size], tonic: i % this.size === 0,
        });
      }
  }

  /** A MIDI note in the field's temperament. */
  tune(midi: number) {
    return this.o.temperament === 'just' ? midi + JUST[(((Math.round(midi) - this.tonic) % 12) + 12) % 12] / 100 : midi;
  }

  at(col: number, row: number): Tuft | undefined {
    return col >= 0 && col < this.o.across && row >= 0 && row < this.o.rows ? this.tufts[row * this.o.across + col] : undefined;
  }

  /** Distance in tuft spacings. */
  distance(a: { x: number; y: number }, b: { x: number; y: number }) {
    return Math.hypot((a.x - b.x) * this.o.across, (a.y - b.y) * this.o.rows);
  }

  /** The tufts in the 3 x 3 block around a place. */
  private near(x: number, y: number) {
    const col = Math.min(this.o.across - 1, Math.max(0, Math.floor(x * this.o.across)));
    const row = Math.min(this.o.rows - 1, Math.max(0, Math.floor(y * this.o.rows)));
    const out: Tuft[] = [];
    for (let r = row - 1; r <= row + 1; r++)
      for (let c = col - 1; c <= col + 1; c++) {
        const t = this.at(c, r);
        if (t) out.push(t);
      }
    return out;
  }

  tuftAt(x: number, y: number) {
    return this.near(x, y).reduce((a, b) => (this.distance(a, { x, y }) <= this.distance(b, { x, y }) ? a : b));
  }

  /** Continuous pitch: each nearby tuft pulls, and more snap makes the closest one win more completely. */
  pitchAt(x: number, y: number) {
    const near = this.near(x, y).map((t) => ({ t, d2: this.distance(t, { x, y }) ** 2 }));
    const first = near.reduce((a, b) => (a.d2 <= b.d2 ? a : b));
    const sharp = 2.6 + 60 * this.o.snap ** 5;
    let sum = 0;
    let weight = 0;
    for (const { t, d2 } of near) {
      const w = Math.exp(-(d2 - first.d2) * sharp);
      sum += w * t.pitch;
      weight += w;
    }
    const soft = sum / weight;
    // The heart of a tuft is exactly in tune at any setting.
    const heart = Math.exp(-first.d2 * 40);
    return soft + (first.t.pitch - soft) * heart;
  }

  /** The tuft closest to a pitch; of several, the one closest to a place. */
  nearest(pitch: number, x = 0.5, y = 0.5) {
    const cost = (t: Tuft) => Math.abs(t.pitch - pitch) * 100 + this.distance(t, { x, y });
    return this.tufts.reduce((a, b) => (cost(a) <= cost(b) ? a : b));
  }

  /** Note name with octave, and how far off it the pitch is in cents. */
  describe(pitch: number) {
    const near = Math.round(pitch);
    return { name: this.flats ? Note.fromMidi(near) : Note.fromMidiSharps(near), cents: Math.round((pitch - this.tune(near)) * 100) };
  }
}
