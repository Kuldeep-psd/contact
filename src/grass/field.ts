import { Noise } from '../synth/effects';
import { Tuning, type TuningOptions } from '../tuning';

export interface FieldOptions extends TuningOptions {
  /** Tufts from left to right, and rows going away. */
  across: number;
  rows: number;
  /** Scale steps from one row to the next; 0 means a whole octave. */
  climb: number;
  snap: number;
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

/**
 * The playing surface. Going across climbs the scale one note at a time; going away climbs in larger steps, so chords
 * are shapes and every direction is a different line. Between tufts the pitch slides continuously.
 */
export class Field extends Tuning {
  readonly tufts: Tuft[] = [];
  /** Scale steps from one row to the next. */
  readonly climb: number;

  constructor(readonly o: FieldOptions) {
    super(o);
    this.climb = o.climb || this.size;
    const rnd = new Noise(11);
    for (let row = 0; row < o.rows; row++)
      for (let col = 0; col < o.across; col++)
        this.tufts.push({
          // Grass does not grow on a grid, but stays close enough to one to learn by hand.
          x: (col + 0.5 + 0.1 * rnd.next()) / o.across, y: (row + 0.5 + 0.1 * rnd.next()) / o.rows,
          col, row, ...this.note(col + row * this.climb),
        });
  }

  at(col: number, row: number): Tuft | undefined {
    return col >= 0 && col < this.o.across && row >= 0 && row < this.o.rows ? this.tufts[row * this.o.across + col] : undefined;
  }

  /** Distance in tuft spacings. */
  distance(a: { x: number; y: number }, b: { x: number; y: number }) {
    return Math.hypot((a.x - b.x) * this.o.across, (a.y - b.y) * this.o.rows);
  }

  /** Whether a place is over the heart of a tuft. Past the outermost ones, whoever is beside you counts, so the edges play too. */
  over(t: Tuft, p: { x: number; y: number }) {
    const within = (v: number, n: number) => Math.min(1 - 0.5 / n, Math.max(0.5 / n, v));
    return this.distance(t, { x: within(p.x, this.o.across), y: within(p.y, this.o.rows) }) < 0.44;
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
}
