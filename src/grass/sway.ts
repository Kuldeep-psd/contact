/** Something touching the grass at a place on the field, moving at a speed in fields per second. */
export interface Touch {
  x: number;
  y: number;
  vx: number;
  vy: number;
  held: boolean;
  /** How strongly its path stays pressed for a moment, 0..1. */
  wake: number;
}

export const GRID_X = 72;
export const GRID_Y = 40;
const CELLS = GRID_X * GRID_Y;
const STEP = 1 / 120;
const STIFF = (2 * Math.PI * 1.9) ** 2;
const LOOSE = 2 * 0.13 * 2 * Math.PI * 1.9;
const LIMIT = 1.5;

/** The field's motion: a grid of springs that can lean in any direction. Four numbers per cell, as the shader reads them. */
export class Sway {
  /** Lean across, lean away, glow, and how trodden the grass is. */
  readonly state = new Float32Array(CELLS * 4);
  private readonly vel = new Float32Array(CELLS * 2);
  private readonly lit = new Float32Array(CELLS);
  private readonly worn = new Float32Array(CELLS * 3);
  /** The path a moving hand leaves: lean across, lean away, strength. It springs back by itself. */
  private readonly wake = new Float32Array(CELLS * 3);
  private left = 0;
  /** Field shape on screen: width over depth. */
  aspect = 2;

  private around(x: number, y: number, reach: number, f: (cell: number, w: number, dx: number, dy: number) => void) {
    const rx = (reach / this.aspect) * 2.4;
    const ry = reach * 2.4;
    for (let j = Math.max(0, Math.floor((y - ry) * GRID_Y)); j < Math.min(GRID_Y, (y + ry) * GRID_Y); j++)
      for (let i = Math.max(0, Math.floor((x - rx) * GRID_X)); i < Math.min(GRID_X, (x + rx) * GRID_X); i++) {
        const dx = ((i + 0.5) / GRID_X - x) * this.aspect;
        const dy = (j + 0.5) / GRID_Y - y;
        f(j * GRID_X + i, Math.exp(-(dx * dx + dy * dy) / (reach * reach)), dx, dy);
      }
  }

  /** Lights the grass where notes are, by how loud they really are. */
  light(notes: { x: number; y: number; level: number }[]) {
    this.lit.fill(0);
    for (const { x, y, level } of notes) {
      const g = Math.min(1, (level * 7) ** 0.55);
      this.around(x, y, 0.085, (c, w) => {
        if (g * w > this.lit[c]) this.lit[c] = g * w;
      });
    }
  }

  flick(x: number, y: number, force: number) {
    this.around(x, y, 0.07, (c, w) => {
      this.vel[c * 2] += force * w;
      this.vel[c * 2 + 1] += force * 0.35 * w;
    });
  }

  /** Presses one stretch of a path into a layer, leaning the way it goes. */
  private stroke(layer: Float32Array, a: { x: number; y: number }, b: { x: number; y: number }, reach: number, strength: number) {
    const dx = (b.x - a.x) * this.aspect;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (length < 0.0008) return;
    // Fill in between reports, so a fast hand leaves a line and not a row of dots.
    const steps = Math.min(24, Math.ceil(length / 0.025));
    for (let s = 1; s <= steps; s++)
      this.around(a.x + ((b.x - a.x) * s) / steps, a.y + ((b.y - a.y) * s) / steps, reach, (c, w) => {
        const on = w * strength;
        if (on > layer[c * 3 + 2]) {
          layer[c * 3] = (1.4 * dx * on) / length;
          layer[c * 3 + 1] = (1.4 * dy * on) / length;
          layer[c * 3 + 2] = on;
        }
      });
  }

  /** Adds one stretch to a path that stays pressed. */
  press(a: { x: number; y: number }, b: { x: number; y: number }) {
    this.stroke(this.worn, a, b, 0.04, 1);
  }

  /** Starts the pressed paths over: for when one has moved or gone. */
  tread(paths: { x: number; y: number }[][]) {
    this.worn.fill(0);
    for (const p of paths) for (let i = 1; i < p.length; i++) this.press(p[i - 1], p[i]);
  }

  private leaveWake(dt: number, touches: Touch[]) {
    const { wake } = this;
    const fade = Math.exp(-dt / 1.5);
    for (let i = 0; i < wake.length; i++) wake[i] *= fade;
    for (const t of touches) if (t.wake) this.stroke(wake, { x: t.x - t.vx * dt, y: t.y - t.vy * dt }, t, 0.058, t.wake);
  }

  update(dt: number, touches: Touch[]) {
    this.leaveWake(dt, touches);
    const { state, vel, worn, wake } = this;
    const pullX = new Float32Array(CELLS);
    const pullY = new Float32Array(CELLS);
    const grip = new Float32Array(CELLS);
    for (const t of touches) {
      const vx = t.vx * this.aspect;
      const speed = Math.hypot(vx, t.vy);
      const carry = Math.min(1.25, 0.2 + speed * 0.55) / (speed || 1);
      this.around(t.x, t.y, t.held ? 0.1 : 0.075, (c, w, dx, dy) => {
        const g = w * (t.held ? 1 : Math.min(1, speed * 1.6));
        if (g <= grip[c]) return;
        grip[c] = g;
        // A pressing hand parts the grass outwards; a moving one also carries it along.
        const r = Math.hypot(dx, dy) + 0.02;
        const part = t.held ? 0.6 : 0.25;
        pullX[c] = (part * dx) / r + vx * carry;
        pullY[c] = (part * dy) / r + t.vy * carry;
      });
    }
    this.left = Math.min(this.left + dt, 0.1);
    while (this.left >= STEP) {
      this.left -= STEP;
      for (let c = 0; c < CELLS; c++) {
        const g = grip[c];
        for (let a = 0; a < 2; a++) {
          const bend = state[c * 4 + a];
          const v = vel[c * 2 + a];
          const force = STIFF * ((wake[c * 3 + 2] > worn[c * 3 + 2] ? wake : worn)[c * 3 + a] - bend) - LOOSE * v + g * (900 * ((a ? pullY[c] : pullX[c]) - bend) - 42 * v);
          vel[c * 2 + a] = v + force * STEP;
          state[c * 4 + a] = Math.max(-LIMIT, Math.min(LIMIT, bend + vel[c * 2 + a] * STEP));
        }
      }
    }
    const rise = 1 - Math.exp(-dt / 0.03);
    const fall = 1 - Math.exp(-dt / 0.16);
    const settle = 1 - Math.exp(-dt / 0.25);
    for (let c = 0; c < CELLS; c++) {
      const glow = state[c * 4 + 2];
      const lit = Math.max(this.lit[c], 0.8 * wake[c * 3 + 2]);
      state[c * 4 + 2] = glow + (lit - glow) * (lit > glow ? rise : fall);
      const flat = Math.max(worn[c * 3 + 2], wake[c * 3 + 2]);
      state[c * 4 + 3] += (flat - state[c * 4 + 3]) * (flat > state[c * 4 + 3] ? rise : settle);
    }
  }

  glowAt(x: number, y: number) {
    return this.state[(Math.min(GRID_Y - 1, Math.floor(y * GRID_Y)) * GRID_X + Math.min(GRID_X - 1, Math.floor(x * GRID_X))) * 4 + 2];
  }
}
