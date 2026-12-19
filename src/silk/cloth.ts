/** Where the cloth is held. `u` and `v` are the place on the cloth, `x` and `y` where that has been taken, in pixels. */
export interface Hold { u: number; v: number; x: number; y: number; lift: number }

/** How much more cloth there is than room for it where it is pulled, across and down. */
const SLACK_X = 1.22;
const SLACK_Y = 1.025;
/** Cloth past each edge of the screen, as a part of the screen. */
const MARGIN = 0.1;
/** There is more above, as a pull draws it down from the rail. */
const ABOVE = 0.24;
const ACROSS = 1 + 2 * MARGIN;
const DOWN = 1 + ABOVE + MARGIN;
const STEP = 1 / 60;
const ROUNDS = 5;
/** Which points are joined: how many columns and rows apart, how much shorter than the cloth between them, and how stiffly. */
const THREADS = [[1, 0, 1, 0.3, 0.95], [0, 1, 1, 0.3, 0.95], [1, 1, 1, 0.2, 0.2], [-1, 1, 1, 0.2, 0.2], [2, 0, 0.975, 0.3, 0.3], [0, 2, 0.995, 0.3, 0.3]];

/** A fold: a narrow crest with a wide hollow beside it, -1 to 1. */
const fold = (turn: number) => 2 * ((1 + Math.sin(turn)) / 2) ** 1.8 - 1;

/** Folds that fan out from where the cloth is gathered, somewhere above its top edge. All in points of the grid. */
function fan(k: number, j: number, x: number, above: number, folds: number) {
  const t = Math.atan2(k - x, j + above);
  const wide = fold(t * folds + 0.8 * Math.sin(t * 5) + 0.7 * Math.sin(j * 0.08)) * (0.7 + 0.3 * Math.sin(j * 0.07 + t * 6));
  const fine = fold(t * folds * 2.3 + 1.2 * Math.sin(j * 0.09)) * (0.5 + 0.5 * Math.sin(t * 7 + j * 0.05));
  return 2 * wide + 0.6 * fine;
}

/** How the cloth falls when nobody touches it, in cells towards you: from two gathers, in wide folds of which no two are alike. */
function drape(k: number, j: number) {
  const t = Math.max(0, Math.min(1, (k - 30) / 24));
  const right = t * t * (3 - 2 * t);
  const between = fold(k * 0.42 - j * 0.06 + 0.8 * Math.sin(j * 0.07)) * Math.exp(-(((k - 43) / 9) ** 2));
  return fan(k, j, 20, 24, 17) * (1 - right) + fan(k, j, 70, 34, 20) * right + 1.1 * Math.sin(k * 0.12 + j * 0.06) + 1.1 * between;
}

/** A sheet hanging from its top edge, the hem free below the screen: points joined by threads. Positions are in pixels, `z` towards you. Places on it run 0..1 over the screen. */
export class Cloth {
  cols = 0;
  rows = 0;
  /** x, y, z and how taut for each point, row by row: the shape the picture reads. Taut is how long its threads are, for how long they should be. */
  at = new Float32Array(0);
  private was = new Float32Array(0);
  private home = new Float32Array(0);
  /** Where each point is drawn to, x, y and z, and how firmly: home, unless cloth near it is pulled. */
  private rest = new Float32Array(0);
  private fall = new Float32Array(0);
  /** How far each point is in a pull, 0 to 1. It follows the hand a little late, so that nothing jumps when one comes or goes. */
  private pulled = new Float32Array(0);
  /** For each kind of thread, how long each one is as the cloth falls, and how long it is now: a pull brings more cloth in. */
  private lengths: { calm: Float32Array; now: Float32Array; most: number }[] = [];
  /** Pixels from one point to the next. */
  cell = 1;
  /** What part of the screen's size the sheet has, and how far beyond the top left corner it begins. */
  readonly span = { x: ACROSS, y: DOWN };
  readonly before = { x: MARGIN, y: ABOVE };
  private width = 1;
  private height = 1;
  private left = 0;
  private time = 0;

  /** Returns whether it is a new sheet. */
  resize(width: number, height: number, across: number) {
    if (width === this.width && height === this.height) return false;
    const [w, h, was] = [this.width, this.height, this.cell];
    this.width = width;
    this.height = height;
    this.cell = Math.max(width, height) / across;
    const [cols, rows] = [width * ACROSS, height * DOWN].map((s) => Math.ceil(s / this.cell) + 1);
    const old = this.cols === cols && this.rows === rows ? this.at : undefined;
    this.cols = cols;
    this.rows = rows;
    const n = cols * rows;
    this.at = new Float32Array(n * 4);
    this.home = new Float32Array(n * 2);
    this.rest = new Float32Array(n * 4);
    if (!old) this.pulled = new Float32Array(n);
    this.fall = Float32Array.from({ length: n }, (_, i) => this.cell * drape(i % cols, Math.floor(i / cols)));
    const [gx, gy] = [(width * ACROSS) / (cols - 1), (height * DOWN) / (rows - 1)];
    for (let j = 0, i = 0; j < rows; j++)
      for (let k = 0; k < cols; k++, i++) {
        const [x, y] = [k * gx - width * MARGIN, j * gy - height * ABOVE];
        this.home[i * 2] = x;
        this.home[i * 2 + 1] = y;
        this.at.set(old ? [(old[i * 4] * width) / w, (old[i * 4 + 1] * height) / h, (old[i * 4 + 2] * this.cell) / was, 1] : [x, y, this.fall[i], 1], i * 4);
      }
    this.lengths = THREADS.map(([across, down, part]) => {
      const flat = Math.hypot(across * gx, down * gy);
      const calm = Float32Array.from({ length: n }, (_, i) => Math.hypot(flat, (this.fall[i + down * cols + across] ?? this.fall[i]) - this.fall[i]));
      return { calm, now: calm.slice(), most: part * Math.hypot(across * gx * SLACK_X, down * gy * SLACK_Y) };
    });
    this.was = this.at.slice();
    this.left = 0;
    this.follow([]);
    if (!old) for (let i = 0; i < 50; i++) this.step([], 0, 0);
    return true;
  }

  /** The part of the screen a point on the grid belongs to. */
  place(col: number, row: number) {
    return { u: (col / (this.cols - 1)) * ACROSS - MARGIN, v: (row / (this.rows - 1)) * DOWN - ABOVE };
  }
  private grid(u: number, v: number) {
    return { col: ((u + MARGIN) / ACROSS) * (this.cols - 1), row: ((v + ABOVE) / DOWN) * (this.rows - 1) };
  }

  /** What part of the cloth is under a point on the screen. */
  under(x: number, y: number) {
    let best = Infinity;
    let found = 0;
    for (let i = 0; i < this.at.length; i += 4) {
      const d = (this.at[i] - x) ** 2 + (this.at[i + 1] - y) ** 2 - this.at[i + 2] * 2;
      if (d < best) [best, found] = [d, i / 4];
    }
    const { u, v } = this.place(found % this.cols, Math.floor(found / this.cols));
    const within = (a: number) => Math.max(-0.5, Math.min(0.5, a / this.cell)) * this.cell;
    const clamp = (a: number) => Math.max(0, Math.min(0.9999, a));
    return { u: clamp(u + within(x - this.at[found * 4]) / this.width), v: clamp(v + within(y - this.at[found * 4 + 1]) / this.height) };
  }

  /** Where a place on the cloth is now. */
  where(u: number, v: number) {
    const { col, row } = this.grid(u, v);
    const [c, r] = [Math.min(this.cols - 2, Math.max(0, Math.floor(col))), Math.min(this.rows - 2, Math.max(0, Math.floor(row)))];
    const [a, b] = [col - c, row - r];
    const read = (k: number) => {
      const p = (j: number, i: number) => this.at[((r + j) * this.cols + c + i) * 4 + k];
      return (p(0, 0) * (1 - a) + p(0, 1) * a) * (1 - b) + (p(1, 0) * (1 - a) + p(1, 1) * a) * b;
    };
    return { x: read(0), y: read(1) };
  }

  /** Pixels the cloth gives before it is taut. */
  get slack() {
    return Math.max(96, Math.min(this.width, this.height) * 0.21);
  }
  /** How far the cloth comes when a hand moves this far: along with it at first, then less and less until it is taut. */
  give(far: number) {
    const half = this.slack / 2;
    return far < half ? far : half * (2 - Math.exp(1 - far / half));
  }
  /** The reverse: how far the hand must have moved. */
  given(come: number) {
    const half = this.slack / 2;
    return come < half ? come : half * (1 - Math.log(Math.max(0.02, 2 - come / half)));
  }
  /**
   * Where a place on the cloth gets to when it is taken at `from` and the hand goes to `to`. Silk does not stretch, so it
   * stops when it is taut, and the other holds keep it back: it can't get far from them, or past them.
   */
  reach({ u, v }: { u: number; v: number }, from: { x: number; y: number }, to: { x: number; y: number }, others: Hold[]) {
    const { width, height, slack } = this;
    const far = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    const share = this.give(far) / far;
    let [x, y] = [from.x + (to.x - from.x) * share, from.y + (to.y - from.y) * share];
    const keep = (cx: number, cy: number, most: number) => {
      const d = Math.hypot(x - cx, y - cy);
      if (d > most) [x, y] = [cx + ((x - cx) * most) / d, cy + ((y - cy) * most) / d];
    };
    for (let round = 0; round < 4; round++) {
      keep(u * width, v * height, slack * 1.3);
      for (const o of others) {
        const [ax, ay] = [(u - o.u) * width, (v - o.v) * height];
        const apart = Math.hypot(ax, ay) || 1;
        keep(o.x, o.y, apart + slack * 0.6);
        const along = ((x - o.x) * ax + (y - o.y) * ay) / apart;
        const short = apart * 0.5 - along;
        if (short > 0) [x, y] = [x + (ax / apart) * short, y + (ay / apart) * short];
      }
    }
    return { x, y };
  }

  /** A soft push at a place on the cloth, away from you. */
  poke(u: number, v: number, force: number) {
    const { col, row } = this.grid(u, v);
    for (let j = 0, i = 0; j < this.rows; j++)
      for (let k = 0; k < this.cols; k++, i++) {
        const d = ((k - col) ** 2 + (j - row) ** 2) / 10;
        if (d < 5) this.was[i * 4 + 2] += force * this.cell * 0.5 * Math.exp(-d);
      }
  }

  /** `front` is how far across the breeze has come, round and round, or -1 for none. `gust` is how strong the air is. */
  move(dt: number, holds: Hold[], front: number, gust: number) {
    this.left = Math.min(this.left + dt, 3 * STEP);
    if (this.left >= STEP) this.follow(holds);
    const steps = Math.floor(this.left / STEP);
    for (let i = 0; i < steps; i++) this.step(holds, front, gust);
    this.left -= steps * STEP;
    if (steps) this.tighten();
  }

  private tighten() {
    const { at, cols, rows } = this;
    const [across, down] = [this.lengths[0].now, this.lengths[1].now];
    const row = cols * 4;
    for (let p = 0, i = 0; p < at.length; p += 4, i++) {
      const q = i % cols < cols - 1 ? p + 4 : p - 4, r = i < (rows - 1) * cols ? p + row : p - row;
      const a = (at[q] - at[p]) ** 2 + (at[q + 1] - at[p + 1]) ** 2 + (at[q + 2] - at[p + 2]) ** 2;
      const b = (at[r] - at[p]) ** 2 + (at[r + 1] - at[p + 1]) ** 2 + (at[r + 2] - at[p + 2]) ** 2;
      at[p + 3] = Math.sqrt(Math.max(a / across[Math.min(p, q) >> 2] ** 2, b / down[Math.min(p, r) >> 2] ** 2));
    }
  }

  /** A pull brings the cloth around it along: the farther, the wider, so that it never folds through itself. */
  private follow(holds: Hold[]) {
    const { home, rest, fall, width, height, cell } = this;
    const pulls = holds.map(({ u, v, x, y }) => {
      const [dx, dy] = [x - u * width, y - v * height];
      return { x: u * width, y: v * height, dx, dy, near: 1 / Math.max(8 * cell, 3 * Math.hypot(dx, dy)) ** 2 };
    });
    for (let i = 0, h = 0, r = 0; h < home.length; i++, h += 2, r += 4) {
      let x = 0, y = 0, all = 0;
      for (const p of pulls) {
        const w = 1 - ((home[h] - p.x) ** 2 + (home[h + 1] - p.y) ** 2) * p.near;
        if (w <= 0) continue;
        x += p.dx * w * w;
        y += p.dy * w * w;
        all += w * w;
      }
      const share = all > 1 ? 1 / all : 1;
      rest[r] = home[h] + x * share;
      rest[r + 1] = home[h + 1] + y * share;
      const pulled = (this.pulled[i] += (Math.min(1, all) - this.pulled[i]) * 0.12);
      rest[r + 2] = fall[i] * (1 - pulled);
      rest[r + 3] = 0.008 + 0.02 * pulled;
      for (const { calm, now, most } of this.lengths) now[i] = calm[i] + Math.max(0, most - calm[i]) * pulled;
    }
  }

  private step(holds: Hold[], front: number, gust: number) {
    const { at, was, home, rest, cols, rows, cell } = this;
    const t = (this.time += STEP);
    const n = cols * rows;
    for (let i = 0; i < n; i++) {
      const [q, k, j] = [i * 4, i % cols, (i / cols) | 0];
      const [x, y, z] = [at[q], at[q + 1], at[q + 2]];
      const [hx, hy, hz, tether] = [rest[i * 4], rest[i * 4 + 1], rest[i * 4 + 2], rest[i * 4 + 3]];
      // Every point is drawn home a little, so that each chord stays where you learned it to be.
      let d = k / cols - front;
      d -= Math.floor(d + 0.5);
      const wave = front < 0 ? 0 : Math.exp(-d * d * 120);
      // It hangs from the top, so the further down the more it sways.
      const air = gust * cell * (0.35 + (1.1 * j) / rows) * (0.004 * Math.sin(t * 0.9 + k * 0.11 + j * 0.06) + 0.03 * wave * (0.7 + 0.3 * Math.sin(j * 0.16 + t * 1.3)));
      at[q] = x + (x - was[q]) * 0.95 + (hx - x) * tether;
      at[q + 1] = y + (y - was[q + 1]) * 0.95 + (hy - y) * tether + cell * (j === rows - 1 ? 0.1 : 0.015);
      at[q + 2] = z + (z - was[q + 2]) * 0.96 + (hz - z) * 0.01 + air;
      was[q] = x;
      was[q + 1] = y;
      was[q + 2] = z;
    }
    const gx = home[2] - home[0];
    const gy = home[cols * 2 + 1] - home[1];
    for (let round = 0; round < ROUNDS; round++) {
      // The longer ones keep it from creasing sharply.
      for (let i = 0; i < (round % 2 ? THREADS.length : 2); i++) this.threads(i);
      for (const h of holds) this.hold(h);
      this.part(1, 0, 0, gx * 0.2);
      this.part(0, 1, 1, gy * 0.2);
      this.unturn(gx * gy * 0.06);
      this.hang();
    }
  }

  /** Keeps neighbours in order along x (0) or y (1), so that spare cloth stands up in a ridge and never lies over itself. */
  private part(across: number, down: number, axis: number, least: number) {
    const { at, cols, rows } = this;
    const hop = (down * cols + across) * 4;
    for (let j = 0; j < rows - down; j++) {
      let p = j * cols * 4 + axis;
      for (const end = ((j + 1) * cols - across) * 4; p < end; p += 4) {
        const short = least - (at[p + hop] - at[p]);
        if (short <= 0) continue;
        at[p] -= short / 2;
        at[p + hop] += short / 2;
      }
    }
  }

  /** The same for the corners of every cell: each has to face you, by at least this much area. */
  private unturn(least: number) {
    const { cols, rows } = this;
    const down = cols * 4;
    for (let j = 0; j < rows - 1; j++)
      for (let p = j * down, end = p + down - 4; p < end; p += 4) {
        this.corner(p, p + 4, p + down, least);
        this.corner(p + down + 4, p + down, p + 4, least);
      }
  }
  private corner(p: number, q: number, r: number, least: number) {
    const { at } = this;
    const ax = at[q] - at[p], ay = at[q + 1] - at[p + 1], bx = at[r] - at[p], by = at[r + 1] - at[p + 1];
    const short = least - (ax * by - ay * bx);
    if (short <= 0) return;
    const push = short / (ax * ax + ay * ay + bx * bx + by * by + (by - ay) ** 2 + (ax - bx) ** 2 + 1e-6);
    at[q] += by * push; at[q + 1] -= bx * push;
    at[r] -= ay * push; at[r + 1] += ax * push;
    at[p] += (ay - by) * push; at[p + 1] += (bx - ax) * push;
  }

  /** It is held along the top, and the sides keep their distance. More comes in from there when it is pulled, but no border is ever seen. */
  private hang() {
    const { at, rest, fall, cols, rows, width, height } = this;
    for (let j = 0; j < rows; j++)
      for (let k = 0; k < cols; k += j && j < rows - 1 ? cols - 1 : 1) {
        const i = j * cols + k;
        const [x, y] = [rest[i * 4], rest[i * 4 + 1]];
        at[i * 4] = k === 0 ? Math.min(x, -8) : k === cols - 1 ? Math.max(x, width + 8) : j === 0 ? x : at[i * 4];
        // The sides fall as they like, and so does the heavy hem. It only never comes into view.
        at[i * 4 + 1] = j === 0 ? Math.min(at[i * 4 + 1] + (y - at[i * 4 + 1]) * 0.02, -8) : j === rows - 1 ? Math.max(at[i * 4 + 1], height + 8) : at[i * 4 + 1];
        if (!j) at[i * 4 + 2] = fall[k];
      }
  }

  /** Brings every pair of points this far apart on the grid towards its proper distance. */
  private threads(kind: number) {
    const [across, down, , stiff, hard] = THREADS[kind];
    const length = this.lengths[kind].now;
    const { at, cols, rows } = this;
    const half = stiff * 0.5;
    // Silk gives way at once when it is pushed together, and not at all when it is pulled.
    const taut = hard * 0.5;
    const hop = (down * cols + across) * 4;
    const from = across < 0 ? -across : 0, to = cols - Math.max(0, across);
    for (let j = 0; j < rows - down; j++) {
      let p = (j * cols + from) * 4;
      for (const end = (j * cols + to) * 4; p < end; p += 4) {
        const q = p + hop;
        const rest = length[p >> 2];
        const px = at[p], py = at[p + 1], pz = at[p + 2];
        const qx = at[q], qy = at[q + 1], qz = at[q + 2];
        const dx = qx - px, dy = qy - py, dz = qz - pz;
        const far = dx * dx + dy * dy + dz * dz + 1e-9;
        const by = (far > rest * rest ? taut : half) * (1 - rest / Math.sqrt(far));
        at[p] = px + dx * by; at[p + 1] = py + dy * by; at[p + 2] = pz + dz * by;
        at[q] = qx - dx * by; at[q + 1] = qy - dy * by; at[q + 2] = qz - dz * by;
      }
    }
  }

  /** A pinch: what is under the fingers goes where they go, gathered a little. */
  private hold({ u, v, x, y, lift }: Hold) {
    const { at, cols, rows, cell } = this;
    const { col, row } = this.grid(u, v);
    for (let j = Math.max(0, Math.ceil(row - 3)); j <= Math.min(rows - 1, row + 3); j++)
      for (let k = Math.max(0, Math.ceil(col - 3)); k <= Math.min(cols - 1, col + 3); k++) {
        const [dx, dy] = [k - col, j - row];
        const grip = Math.exp(-(dx * dx + dy * dy) / 1.6);
        if (grip < 0.02) continue;
        const q = (j * cols + k) * 4;
        at[q] += (x + dx * cell * 0.7 - at[q]) * grip;
        at[q + 1] += (y + dy * cell * 0.7 - at[q + 1]) * grip;
        at[q + 2] += (lift * cell * 3 - at[q + 2]) * grip * 0.6;
      }
  }
}
