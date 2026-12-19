import { Noise } from '../synth/effects';

/** Straight sides a sheet is cut from before its corners are rounded. The shader reads them in two groups of four. */
export const SIDES = 8;
/** Open water kept between sheets when they are set out, in pixels. */
const GAP = 9;
/** Water kept clear at the sides of the screen. */
const EDGE = 8;
/** How far a sheet floats back after a push. Beyond this it stays where it was put. */
const SLACK = 10;
/** Seconds for the water to calm after a push. */
const CALM = 4;
/** Seconds before the same two sheets can ring each other again. */
const REST = 0.16;

/** One sheet of ice. Places are in pixels from the top left of the stage; x and y are its middle. */
export interface Floe {
  x: number; y: number; vx: number; vy: number;
  /** Where it floats back to. */
  homeX: number; homeY: number;
  /** Half its width, about. */
  r: number;
  turn: number; spin: number;
  /** How far it leans, and how fast that is changing. */
  leanX: number; leanY: number; leanVx: number; leanVy: number;
  /** Its sides: which way each faces, and how far from the middle it is, for a sheet of size 1. */
  nx: number[]; ny: number[]; h: number[];
  /** Its corners, as they are once rounded. */
  corners: [number, number][];
  /** Picks its frost, cracks and figures. */
  seed: number;
}

/** A finger in the water, pushing. */
export interface Push { x: number; y: number; r: number; vx: number; vy: number }

/** The water and what floats on it: sheets set out by size, pushed about, and ringing where they meet. */
export class Pond {
  floes: Floe[] = [];
  width = 1;
  height = 1;
  private top = 0;
  private bottom = 1;
  private clock = 0;
  /** When a hand last pushed. Until the water has calmed, sheets stay where they end up; after that they keep their places. */
  private pushed = -Infinity;
  /** Where everything was before the Sound panel took the bottom of the water. */
  private kept?: { bottom: number; clock: number; homes: number[][] };
  private readonly met = new Map<number, number>();
  /** Two sheets have met, at this speed in pixels a second. */
  onBump: (a: number, b: number, speed: number) => void = () => {};

  /** Cuts new sheets, biggest first, and sets them out. */
  fill(count: number) {
    this.floes = Array.from({ length: count }, (_, i) => {
      const rnd = new Noise(101 + i * 7);
      const f: Floe = { x: 0, y: 0, vx: 0, vy: 0, homeX: 0, homeY: 0, r: 1, turn: rnd.next() * Math.PI, spin: 0, leanX: 0, leanY: 0, leanVx: 0, leanVy: 0, nx: [], ny: [], h: [], corners: [], seed: rnd.next() * 0.5 + 0.5 };
      for (let k = 0; k < SIDES; k++) {
        const a = ((k + 0.5 + 0.42 * rnd.next()) / SIDES) * Math.PI * 2;
        f.nx.push(Math.cos(a));
        f.ny.push(Math.sin(a));
        f.h.push(1 + 0.2 * rnd.next());
      }
      f.corners = f.nx.map((x, k) => {
        const n = (k + 1) % SIDES;
        const turn = x * f.ny[n] - f.ny[k] * f.nx[n];
        const [cx, cy] = [(f.h[k] * f.ny[n] - f.h[n] * f.ny[k]) / turn, (f.h[n] * x - f.h[k] * f.nx[n]) / turn];
        const g = gauge(f, cx, cy);
        return [cx / g, cy / g];
      });
      return f;
    });
    this.met.clear();
    this.tidy();
  }

  /** `top` and `bottom` are the edges of the water that nothing covers. */
  resize(width: number, height: number, top: number, bottom: number) {
    if (this.width === width && this.top === top && this.bottom === bottom) return;
    const [sx, sy] = [width / this.width, (bottom - top) / (this.bottom - this.top)];
    // Only the bottom moves when the Sound panel opens, and then everything goes back where it was when it closes.
    const panel = this.width > 1 && sx === 1 && this.top === top;
    const same = this.width > 1 && (panel || Math.abs(Math.log(sx / sy)) < 0.5);
    if (!panel || (this.kept && this.pushed > this.kept.clock)) this.kept = undefined;
    if (panel) this.kept ??= { bottom: this.bottom, clock: this.clock, homes: this.floes.map((f) => [f.homeX, f.homeY]) };
    const old = this.top;
    Object.assign(this, { width, height, top, bottom });
    if (!this.floes.length) return;
    // A phone turned on its side has nowhere to keep the old arrangement.
    if (!same) return this.tidy();
    this.size();
    if (this.kept?.bottom === bottom) {
      this.floes.forEach((f, i) => ([f.x, f.y] = [f.homeX, f.homeY] = this.kept!.homes[i]));
      this.kept = undefined;
      return;
    }
    for (const f of this.floes) {
      f.homeX = f.x *= sx;
      f.homeY = f.y = top + (f.y - old) * sy;
    }
    this.settle();
  }

  /** Big ones are low and small ones high; all together they cover most of the water. */
  private size() {
    const n = this.floes.length;
    const small = (i: number) => 0.5 ** (i / Math.max(1, n - 1));
    const sum = this.floes.reduce((s, _, i) => s + small(i) ** 2, 0);
    const big = Math.min(Math.sqrt((0.57 * this.width * (this.bottom - this.top)) / (Math.PI * sum)), this.width * 0.31, (this.bottom - this.top) * 0.26);
    this.floes.forEach((f, i) => (f.r = big * small(i)));
  }

  /** Back to the starting order: from the biggest at the bottom, side to side, up to the smallest. */
  tidy() {
    this.kept = undefined;
    const { floes, width } = this;
    this.size();
    const rows: Floe[][] = [[]];
    let used = 0;
    for (const f of floes) {
      if (rows.at(-1)!.length && used + 2 * f.r + GAP > width - 2 * GAP) {
        rows.push([]);
        used = 0;
      }
      rows.at(-1)!.push(f);
      used += 2 * f.r + GAP;
    }
    // The last row is not left with one lonely sheet.
    const last = rows.at(-1)!;
    const before = rows.at(-2);
    if (before && before.length - last.length > 1) last.unshift(before.pop()!);
    const tall = rows.map((row) => 2 * row[0].r);
    const spare = (this.bottom - this.top - tall.reduce((a, b) => a + b)) / rows.length;
    const rnd = new Noise(5);
    let y = this.bottom;
    rows.forEach((row, j) => {
      const free = (width - row.reduce((s, f) => s + 2 * f.r, 0)) / (row.length + 0.6);
      let x = free * 0.8;
      for (const f of j % 2 ? [...row].reverse() : row) {
        f.homeX = f.x = x + f.r + rnd.next() * free * 0.22;
        f.homeY = f.y = y - spare / 2 - tall[j] / 2 + rnd.next() * Math.min(40, f.r * 0.3);
        f.vx = f.vy = f.spin = 0;
        x += 2 * f.r + free;
      }
      y -= tall[j] + spare;
    });
    this.settle();
  }

  /** Moves sheets apart, without any of it being heard, until none overlap. */
  private settle() {
    for (let i = 0; i < 200; i++) {
      this.part(GAP, false);
      for (const f of this.floes) this.keepIn(f);
    }
    for (const f of this.floes) [f.homeX, f.homeY, f.vx, f.vy] = [f.x, f.y, 0, 0];
  }

  /** How far the edge is from the middle, in this direction. */
  private reach(f: Floe, dx: number, dy: number) {
    const [c, s] = [Math.cos(f.turn), Math.sin(f.turn)];
    return f.r / gauge(f, dx * c + dy * s, dy * c - dx * s);
  }

  /** How deep the corners of one sheet reach into another. */
  private poke(a: Floe, b: Floe, gap: number) {
    const [c, s, p, q] = [Math.cos(a.turn), Math.sin(a.turn), Math.cos(b.turn), Math.sin(b.turn)];
    let deep = 0;
    for (const [cx, cy] of a.corners) {
      const [x, y] = [a.x + a.r * (cx * c - cy * s) - b.x, a.y + a.r * (cy * c + cx * s) - b.y];
      const far = Math.hypot(x, y);
      if (far > b.r * 1.4 + gap) continue;
      deep = Math.max(deep, far / gauge(b, x * p + y * q, y * p - x * q) * b.r + gap - far);
    }
    return deep;
  }

  private keepIn(f: Floe) {
    // A corner just off to one side can stick out a little further than the edge straight ahead.
    const out = (dx: number, dy: number) => 1.07 * this.reach(f, dx, dy);
    const x = Math.max(out(-1, 0) + EDGE, Math.min(this.width - out(1, 0) - EDGE, f.x));
    const y = Math.max(this.top + out(0, -1), Math.min(this.bottom - out(0, 1), f.y));
    if (x !== f.x) [f.x, f.vx] = [x, -0.3 * f.vx];
    if (y !== f.y) [f.y, f.vy] = [y, -0.3 * f.vy];
  }

  private part(gap: number, heard: boolean) {
    const { floes } = this;
    for (let i = 0; i < floes.length; i++)
      for (let j = i + 1; j < floes.length; j++) {
        const [a, b] = [floes[i], floes[j]];
        let [dx, dy] = [b.x - a.x, b.y - a.y];
        const d = Math.hypot(dx, dy) || 1;
        if (d > (a.r + b.r) * 1.3 + gap) continue;
        dx /= d;
        dy /= d;
        // Along the line between their middles, then at any corner that has got past it.
        const over = Math.max(this.reach(a, dx, dy) + this.reach(b, -dx, -dy) + gap - d, this.poke(a, b, gap), this.poke(b, a, gap));
        if (over <= 0) continue;
        // The bigger one gives way less.
        const share = b.r ** 2 / (a.r ** 2 + b.r ** 2);
        a.x -= dx * over * share; a.y -= dy * over * share;
        b.x += dx * over * (1 - share); b.y += dy * over * (1 - share);
        if (!heard) continue;
        const speed = (a.vx - b.vx) * dx + (a.vy - b.vy) * dy;
        if (speed <= 0) continue;
        const kick = speed * 1.35;
        a.vx -= dx * kick * share; a.vy -= dy * kick * share;
        b.vx += dx * kick * (1 - share); b.vy += dy * kick * (1 - share);
        // Only what a hand set going is heard, or turns them. Sheets that wander into each other just part.
        if (this.clock - this.pushed > CALM) continue;
        const slip = ((a.vx - b.vx) * -dy + (a.vy - b.vy) * dx) * 0.15;
        a.spin += slip / a.r;
        b.spin += slip / b.r;
        const pair = i * 64 + j;
        if (speed > 24 && this.clock - (this.met.get(pair) ?? -1) > REST) this.onBump(i, j, speed);
        this.met.set(pair, this.clock);
      }
  }

  /** `stir` is how much the sheets wander by themselves, in pixels. */
  step(dt: number, pushes: Push[], stir: number) {
    const steps = Math.max(1, Math.ceil(dt * 120));
    const h = dt / steps;
    for (let n = 0; n < steps; n++) {
      this.clock += h;
      for (const f of this.floes) {
        const t = this.clock;
        const toX = f.homeX + stir * Math.sin(t * (0.1 + 0.05 * f.seed) + f.seed * 40);
        const toY = f.homeY + stir * Math.sin(t * (0.13 + 0.04 * f.seed) + f.seed * 90);
        // Within its slack it floats back; pushed further, its place goes with it.
        const off = Math.hypot(f.x - toX, f.y - toY);
        if (off > SLACK && t - this.pushed < CALM) {
          f.homeX += ((f.x - toX) * (off - SLACK)) / off;
          f.homeY += ((f.y - toY) * (off - SLACK)) / off;
        }
        f.vx += ((toX - f.x) * 1.6 - f.vx * 1.9) * h;
        f.vy += ((toY - f.y) * 1.6 - f.vy * 1.9) * h;
        f.spin *= Math.exp(-1.6 * h);
        f.leanVx += (-f.leanX * 60 - f.leanVx * 4.5) * h;
        f.leanVy += (-f.leanY * 60 - f.leanVy * 4.5) * h;
        f.leanX += f.leanVx * h;
        f.leanY += f.leanVy * h;
        f.x += f.vx * h;
        f.y += f.vy * h;
        f.turn += f.spin * h;
        for (const p of pushes) {
          let [dx, dy] = [f.x - p.x, f.y - p.y];
          const d = Math.hypot(dx, dy) || 1;
          dx /= d;
          dy /= d;
          const over = this.reach(f, -dx, -dy) + p.r - d;
          if (over <= 0) continue;
          this.pushed = t;
          f.x += dx * over;
          f.y += dy * over;
          const gain = Math.max(0, p.vx * dx + p.vy * dy - (f.vx * dx + f.vy * dy));
          f.vx += dx * gain;
          f.vy += dy * gain;
          f.spin += ((p.vx * -dy + p.vy * dx) / f.r) * 0.6 * h;
        }
      }
      this.part(0, true);
      for (const f of this.floes) this.keepIn(f);
    }
  }

  /** The sheet here, and how far out on it: 0 in the middle, 1 at the edge. */
  at(x: number, y: number): { i: number; out: number } | undefined {
    let best: { i: number; out: number } | undefined;
    this.floes.forEach((f, i) => {
      const [dx, dy] = [x - f.x, y - f.y];
      if (Math.hypot(dx, dy) > f.r * 1.4) return;
      const [c, s] = [Math.cos(f.turn), Math.sin(f.turn)];
      const out = gauge(f, (dx * c + dy * s) / f.r, (dy * c - dx * s) / f.r);
      if (out <= 1 && (!best || out < best.out)) best = { i, out };
    });
    return best;
  }

  /** Presses a sheet down on the side of a place. */
  press(i: number, x: number, y: number, force: number) {
    const f = this.floes[i];
    f.leanVx += ((x - f.x) / f.r) * force;
    f.leanVy += ((y - f.y) / f.r) * force;
  }
}

/** Where a place is between the middle of a sheet (0) and its edge (1): a polygon with rounded corners. The shader does the same. */
export function gauge(f: Pick<Floe, 'nx' | 'ny' | 'h'>, x: number, y: number) {
  let sum = 0;
  for (let k = 0; k < SIDES; k++) sum += Math.max(0, (x * f.nx[k] + y * f.ny[k]) / f.h[k]) ** 20;
  return sum ** (1 / 20);
}
