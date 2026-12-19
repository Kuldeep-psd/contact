import { Noise } from '../synth/effects';
import type { Lie } from './events';

/** Inks there can be at once. */
export const INKS = 8;
/** Specks of colour that one ink can have. They go where the water goes, and are what its sound is worked out from. */
export const SPECKS = 400;
const STEP = 1 / 60;
/** Squares the water is cut into to see which inks are in the same place. */
const [ACROSS, DOWN] = [14, 10];
/** Seconds that water goes on moving for, about, once nothing stirs it. */
const CALM = 2.6;
/** Water welling up where a drop falls: where, how much of it in square cells, how wide, how long it has been, and whether it is clear or ink. */
interface Well { x: number; y: number; area: number; wide: number; age: number; seed: number; clear: boolean }
const WELLS = 0.55;

export interface Drop {
  count: number;
  x: Float32Array;
  y: Float32Array;
  /** How many of its specks have been drawn. */
  shown: number;
  /** It is another ink than the one last drawn here, whose picture has to go. */
  anew: boolean;
}

/** A dish of still water that can be stirred. Places and speeds are in cells; the page speaks in parts of the screen, 0 to 1. */
export class Water {
  width = 8;
  height = 8;
  /** Cells per second, across and down. Two numbers for each cell, as the picture reads them. */
  flow = new Float32Array(0);
  private was = new Float32Array(0);
  private press = new Float32Array(0);
  private source = new Float32Array(0);
  private spin = new Float32Array(0);
  readonly inks: Drop[] = Array.from({ length: INKS }, () => ({ count: 0, x: new Float32Array(SPECKS), y: new Float32Array(SPECKS), shown: 0, anew: false }));
  wells: Well[] = [];
  private left = 0;
  private time = 0;
  private readonly rnd = new Noise(17);
  private readonly bins = Array.from({ length: INKS }, () => new Float32Array(ACROSS * DOWN));

  /** `cells` is how many there are along the longer side. */
  constructor(width: number, height: number, cells: number) {
    const long = Math.max(width, height);
    const [w, h] = [Math.round((width / long) * cells), Math.round((height / long) * cells)];
    Object.assign(this, { width: w, height: h });
    this.flow = new Float32Array(w * h * 2);
    this.was = new Float32Array(w * h * 2);
    this.press = new Float32Array(w * h);
    this.source = new Float32Array(w * h);
    this.spin = new Float32Array(w * h);
  }

  /** How the water itself is moving, to go on from later. */
  get motion() {
    return { flow: this.flow.slice(), wells: this.wells.map((w) => ({ ...w })), time: this.time };
  }
  set motion({ flow, wells, time }) {
    this.flow.set(flow);
    Object.assign(this, { wells, time });
  }

  /** A drop falls, and pushes what is there aside. `size` is 1 for an ordinary one. */
  well(u: number, v: number, size: number, clear = false) {
    if (this.wells.length >= 24) this.wells.shift();
    const wide = 2.6 * Math.sqrt(size);
    this.wells.push({ x: u * this.width, y: v * this.height, area: 62 * size, wide, age: 0, seed: this.rnd.next() * 50, clear });
  }
  /** Adds colour to one ink. `amount` is a part of all it can have. */
  pour(ink: number, u: number, v: number, amount: number, wide = 1.7) {
    const d = this.inks[ink];
    for (let n = Math.round(amount * SPECKS); n > 0 && d.count < SPECKS; n--) {
      const [turn, far] = [this.rnd.next() * Math.PI, Math.sqrt(Math.abs(this.rnd.next())) * wide];
      d.x[d.count] = this.inside(u * this.width + Math.cos(turn) * far, this.width);
      d.y[d.count++] = this.inside(v * this.height + Math.sin(turn) * far, this.height);
    }
  }
  clear(ink: number) {
    this.inks[ink].count = this.inks[ink].shown = 0;
  }
  private inside(x: number, size: number) {
    return Math.max(0.5, Math.min(size - 0.5, x));
  }

  /** Drags the water along from one place towards another, at the speed of the hand, in screens per second. */
  stir(u: number, v: number, du: number, dv: number, dt: number) {
    const { width: w, height: h, flow } = this;
    const [px, py] = [u * w - 0.5, v * h - 0.5];
    let [vx, vy] = [du * w, dv * h];
    const fast = Math.hypot(vx, vy);
    if (fast > 190) [vx, vy] = [(vx * 190) / fast, (vy * 190) / fast];
    const wide = Math.max(w, h) * 0.035;
    const take = 1 - Math.exp(-dt * 16);
    for (let j = Math.max(0, Math.floor(py - wide * 2.5)); j < Math.min(h, py + wide * 2.5); j++)
      for (let i = Math.max(0, Math.floor(px - wide * 2.5)); i < Math.min(w, px + wide * 2.5); i++) {
        const near = take * Math.exp(-((i - px) ** 2 + (j - py) ** 2) / (wide * wide));
        const at = (j * w + i) * 2;
        flow[at] += (vx - flow[at]) * near;
        flow[at + 1] += (vy - flow[at + 1]) * near;
      }
  }

  /** Runs on. `drift` is how strongly the water moves by itself, 0 to 1. */
  move(dt: number, drift: number) {
    this.left = Math.min(0.1, this.left + dt);
    while (this.left >= STEP) {
      this.left -= STEP;
      this.step(drift);
    }
  }

  private step(drift: number) {
    this.time += STEP;
    this.carry();
    this.swirl(drift);
    this.settle();
    this.specks();
  }

  /** Reads the flow between cells, into `into`. */
  private read(from: Float32Array, x: number, y: number, into: Float32Array) {
    const { width: w, height: h } = this;
    x = Math.max(0, Math.min(w - 1.001, x));
    y = Math.max(0, Math.min(h - 1.001, y));
    const [i, j] = [x | 0, y | 0];
    const fx = x - i, fy = y - j;
    const a = (j * w + i) * 2, b = a + w * 2;
    const p = (1 - fx) * (1 - fy), q = fx * (1 - fy), r = (1 - fx) * fy, s = fx * fy;
    into[0] = from[a] * p + from[a + 2] * q + from[b] * r + from[b + 2] * s;
    into[1] = from[a + 1] * p + from[a + 3] * q + from[b + 1] * r + from[b + 3] * s;
  }
  private readonly got = new Float32Array(2);

  /** The water carries its own movement along, and slowly tires. */
  private carry() {
    const { width: w, height: h, got } = this;
    [this.was, this.flow] = [this.flow, this.was];
    const { was, flow } = this;
    const keep = Math.exp(-STEP / CALM);
    for (let j = 0, at = 0; j < h; j++)
      for (let i = 0; i < w; i++, at += 2) {
        this.read(was, i - was[at] * STEP, j - was[at + 1] * STEP, got);
        flow[at] = got[0] * keep;
        flow[at + 1] = got[1] * keep;
      }
  }

  /** Keeps small eddies alive, which a grid this coarse would lose, and lets the whole of it drift. */
  private swirl(drift: number) {
    const { width: w, height: h, flow, spin, time } = this;
    for (let j = 1; j < h - 1; j++)
      for (let i = 1; i < w - 1; i++) {
        const at = (j * w + i) * 2;
        spin[j * w + i] = (flow[at + 3] - flow[at - 1] - flow[at + w * 2] + flow[at - w * 2]) / 2;
      }
    const [kx, ky] = [(2 * Math.PI) / w, (2 * Math.PI) / h];
    for (let j = 2; j < h - 2; j++)
      for (let i = 2; i < w - 2; i++) {
        const c = j * w + i;
        const gx = Math.abs(spin[c + 1]) - Math.abs(spin[c - 1]);
        const gy = Math.abs(spin[c + w]) - Math.abs(spin[c - w]);
        const push = (9 * spin[c] * STEP) / (Math.hypot(gx, gy) + 1e-3);
        // Wide, slow turns that never repeat.
        const [x, y] = [i * kx, j * ky];
        const s = drift * STEP * 1.7;
        flow[c * 2] += gy * push + s * (Math.sin(y * 1.5 + time * 0.11) * Math.cos(x + time * 0.07) + 0.6 * Math.sin(y * 3 - x + time * 0.17));
        flow[c * 2 + 1] += -gx * push - s * (Math.sin(x * 1.5 - time * 0.09) * Math.cos(y + time * 0.05) + 0.6 * Math.sin(x * 3 + y - time * 0.13));
      }
  }

  /** Water cannot be squeezed, so whatever flows in must flow out, except where a drop wells up. */
  private settle() {
    const { width: w, height: h, flow, press, source } = this;
    source.fill(0);
    for (const s of this.wells) {
      // Fast to begin with, then easing off.
      const rate = (s.area * 2 * Math.max(0, 1 - s.age / WELLS)) / WELLS;
      let sum = 0;
      const reach = Math.ceil(s.wide * 2.2);
      const each = (f: (c: number, near: number) => void) => {
        for (let j = Math.max(1, Math.floor(s.y - reach)); j < Math.min(h - 1, s.y + reach); j++)
          for (let i = Math.max(1, Math.floor(s.x - reach)); i < Math.min(w - 1, s.x + reach); i++) {
            const [dx, dy] = [i + 0.5 - s.x, j + 0.5 - s.y];
            const turn = Math.atan2(dy, dx);
            // Never quite round, so that it spreads in fingers.
            const uneven = 1 + 0.35 * Math.sin(turn * 3 + s.seed) + 0.3 * Math.sin(turn * 7 + s.seed * 3);
            f(j * w + i, Math.exp(-(dx * dx + dy * dy) / (s.wide * s.wide)) * uneven);
          }
      };
      each((_, near) => (sum += near));
      each((c, near) => (source[c] += (near / sum) * rate));
      s.age += STEP;
    }
    this.wells = this.wells.filter((s) => s.age < WELLS);
    let mean = 0;
    for (const s of source) mean += s;
    // The dish is full, so as much must leave as comes in.
    mean /= w * h;
    // Nothing goes through the sides.
    for (let i = 0; i < w; i++) flow[i * 2 + 1] = flow[((h - 1) * w + i) * 2 + 1] = 0;
    for (let j = 0; j < h; j++) flow[j * w * 2] = flow[(j * w + w - 1) * 2] = 0;
    const { spin: lack } = this;
    for (let j = 0, c = 0; j < h; j++)
      for (let i = 0; i < w; i++, c++) {
        const r = i < w - 1 ? flow[c * 2 + 2] : 0, l = i ? flow[c * 2 - 2] : 0;
        const d = j < h - 1 ? flow[(c + w) * 2 + 1] : 0, u = j ? flow[(c - w) * 2 + 1] : 0;
        lack[c] = (r - l + d - u) / 2 - source[c] + mean;
      }
    for (let pass = 0; pass < 28; pass++)
      for (let j = 0; j < h; j++)
        for (let i = (pass + j) & 1; i < w; i += 2) {
          const c = j * w + i;
          const sum = press[i ? c - 1 : c] + press[i < w - 1 ? c + 1 : c] + press[j ? c - w : c] + press[j < h - 1 ? c + w : c];
          press[c] += ((sum - lack[c]) / 4 - press[c]) * 1.7;
        }
    for (let j = 0, c = 0; j < h; j++)
      for (let i = 0; i < w; i++, c++) {
        flow[c * 2] -= (press[i < w - 1 ? c + 1 : c] - press[i ? c - 1 : c]) / 2;
        flow[c * 2 + 1] -= (press[j < h - 1 ? c + w : c] - press[j ? c - w : c]) / 2;
      }
  }

  private specks() {
    const { width: w, height: h, flow, got, rnd } = this;
    for (const { x, y, count } of this.inks)
      for (let i = 0; i < count; i++) {
        this.read(flow, x[i] - 0.5, y[i] - 0.5, got);
        this.read(flow, x[i] - 0.5 + (got[0] * STEP) / 2, y[i] - 0.5 + (got[1] * STEP) / 2, got);
        x[i] = this.inside(x[i] + got[0] * STEP + rnd.next() * 0.02, w);
        y[i] = this.inside(y[i] + got[1] * STEP + rnd.next() * 0.02, h);
      }
  }

  /** How an ink lies in the water now. */
  lie(ink: number): Lie {
    const { count, x, y } = this.inks[ink];
    const { width: w, height: h, got, flow } = this;
    if (!count) return { amount: 0, x: 0.5, high: 0.5, spread: 0, flow: 0 };
    let sx = 0, sy = 0, xx = 0, yy = 0, speed = 0;
    for (let i = 0; i < count; i++) {
      const [u, v] = [x[i] / w, y[i] / h];
      sx += u;
      sy += v;
      xx += u * u;
      yy += v * v;
      this.read(flow, x[i] - 0.5, y[i] - 0.5, got);
      speed += Math.hypot(got[0], got[1]);
    }
    const [mx, my] = [sx / count, sy / count];
    const wide = Math.sqrt(Math.max(0, xx / count - mx * mx + yy / count - my * my));
    return {
      amount: count / SPECKS, x: mx, high: 1 - my,
      // 0.4 is when it is everywhere alike.
      spread: Math.min(1, Math.max(0, (wide - 0.035) / 0.34)),
      flow: 1 - Math.exp(-speed / count / 22),
    };
  }

  /** Counts each ink into squares, for `mixed`. */
  sort() {
    const { width: w, height: h } = this;
    this.inks.forEach(({ count, x, y }, k) => {
      const bins = this.bins[k].fill(0);
      for (let i = 0; i < count; i++) {
        // Shared between the four nearest, so that it changes smoothly.
        const [a, b] = [Math.max(0, Math.min(ACROSS - 1.001, (x[i] / w) * ACROSS - 0.5)), Math.max(0, Math.min(DOWN - 1.001, (y[i] / h) * DOWN - 0.5))];
        const [m, n] = [a | 0, b | 0];
        const [p, q] = [a - m, b - n];
        const c = n * ACROSS + m;
        bins[c] += ((1 - p) * (1 - q)) / count;
        bins[c + 1] += (p * (1 - q)) / count;
        bins[c + ACROSS] += ((1 - p) * q) / count;
        bins[c + ACROSS + 1] += (p * q) / count;
      }
    });
  }
  /** How much of two inks is in the same places, 0 to 1. */
  mixed(a: number, b: number) {
    const [p, q] = [this.bins[a], this.bins[b]];
    let sum = 0;
    for (let i = 0; i < p.length; i++) sum += Math.min(p[i], q[i]);
    return sum;
  }
}
