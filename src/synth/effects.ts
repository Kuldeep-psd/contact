/** Shared space and master chain. Everything works on one stereo sample at a time, with no allocation. */

/** Deterministic noise, so offline renders are repeatable. Returns -1..1. */
export class Noise {
  private s: number;
  constructor(seed = 1) {
    this.s = (seed * 2654435761) >>> 0 || 1;
  }
  next() {
    let s = this.s;
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    this.s = s >>> 0;
    return this.s / 2147483648 - 1;
  }
}

export const softclip = (x: number) => {
  if (x > 3) return 1;
  if (x < -3) return -1;
  const x2 = x * x;
  return (x * (27 + x2)) / (27 + 9 * x2);
};

export class Delay {
  readonly buf: Float32Array;
  private readonly mask: number;
  private w = 0;
  constructor(samples: number) {
    const size = 2 ** Math.ceil(Math.log2(samples + 4));
    this.buf = new Float32Array(size);
    this.mask = size - 1;
  }
  write(x: number) {
    this.w = (this.w + 1) & this.mask;
    this.buf[this.w] = x;
  }
  /** d = 0 is the sample just written. */
  tap(d: number) {
    return this.buf[(this.w - d) & this.mask];
  }
  /** Cubic read, for anything pitched or modulated. Needs d >= 1. */
  read(d: number) {
    const i = Math.floor(d);
    const f = d - i;
    const a = this.tap(i - 1);
    const b = this.tap(i);
    const c = this.tap(i + 1);
    const e = this.tap(i + 2);
    const c1 = 0.5 * (c - a);
    const c2 = a - 2.5 * b + 2 * c - 0.5 * e;
    const c3 = 0.5 * (e - a) + 1.5 * (b - c);
    return ((c3 * f + c2) * f + c1) * f + b;
  }
}

/** A sine and cosine that turn by a fixed step: the same values as Math.sin, for a few multiplications. */
class Wheel {
  sin = 0;
  cos = 1;
  private readonly ds: number;
  private readonly dc: number;
  constructor(step: number) {
    this.ds = Math.sin(step);
    this.dc = Math.cos(step);
  }
  turn() {
    const s = this.sin * this.dc + this.cos * this.ds;
    this.cos = this.cos * this.dc - this.sin * this.ds;
    this.sin = s;
  }
}

const S21 = Math.sin(2.1), C21 = Math.cos(2.1), S36 = Math.sin(3.6), C36 = Math.cos(3.6), S52 = Math.sin(5.2), C52 = Math.cos(5.2);

/** Gentle three-voice ensemble, the width of an analogue string machine. */
export class Ensemble {
  private readonly dl: Delay;
  private readonly dr: Delay;
  private readonly lfo: Wheel;
  l = 0;
  r = 0;
  constructor(private readonly sr: number) {
    this.lfo = new Wheel((2 * Math.PI * 0.37) / sr);
    this.dl = new Delay(sr * 0.03);
    this.dr = new Delay(sr * 0.03);
  }
  process(l: number, r: number, mix: number) {
    this.dl.write(l);
    this.dr.write(r);
    this.lfo.turn();
    const { sin, cos } = this.lfo;
    const base = this.sr * 0.0095;
    const depth = this.sr * 0.0019;
    const wetL = this.dl.read(base + depth * sin) + 0.6 * this.dr.read(base * 1.37 + depth * (sin * C21 + cos * S21));
    const wetR = this.dr.read(base * 1.13 + depth * (sin * C36 + cos * S36)) + 0.6 * this.dl.read(base * 1.51 + depth * (sin * C52 + cos * S52));
    this.l = l * (1 - mix * 0.35) + wetL * mix * 0.62;
    this.r = r * (1 - mix * 0.35) + wetR * mix * 0.62;
  }
}

/** Tape-like ping-pong delay: filtered, slightly unsteady, and it saturates instead of running away. */
export class Echo {
  private readonly dl: Delay;
  private readonly dr: Delay;
  private time: number;
  private lpL = 0;
  private lpR = 0;
  private hpL = 0;
  private hpR = 0;
  private readonly lfo: Wheel;
  private readonly lp: number;
  private readonly hp: number;
  target: number;
  l = 0;
  r = 0;
  constructor(private readonly sr: number) {
    this.lfo = new Wheel((2 * Math.PI * 0.6) / sr);
    this.lp = 1 - Math.exp((-2 * Math.PI * 3600) / sr);
    this.hp = 1 - Math.exp((-2 * Math.PI * 240) / sr);
    this.dl = new Delay(sr * 2.1);
    this.dr = new Delay(sr * 2.1);
    this.time = this.target = sr * 0.6;
  }
  clear() {
    this.dl.buf.fill(0);
    this.dr.buf.fill(0);
    this.lpL = this.lpR = this.hpL = this.hpR = 0;
  }
  process(inL: number, inR: number, feedback: number) {
    this.time += (this.target - this.time) * 0.00008;
    this.lfo.turn();
    const { lp, hp } = this;
    const wow = this.lfo.sin * this.sr * 0.00035;
    const a = this.dl.read(this.time + wow + 2);
    const b = this.dr.read(this.time * 1.0007 - wow + 2);
    this.lpL += lp * (a - this.lpL);
    this.lpR += lp * (b - this.lpR);
    this.hpL += hp * (this.lpL - this.hpL);
    this.hpR += hp * (this.lpR - this.hpR);
    this.l = this.lpL - this.hpL;
    this.r = this.lpR - this.hpR;
    this.dl.write(softclip((inL * 0.8 + inR * 0.2) + this.r * feedback));
    this.dr.write(softclip((inR * 0.35) + this.l * feedback));
  }
}

const GRAINS = 28;

/** Grains of what was just played, scattered over octaves. This is what keeps a soundscape moving after the hand leaves. */
export class Cloud {
  private readonly bufL: Delay;
  private readonly bufR: Delay;
  private readonly pos = new Float64Array(GRAINS);
  private readonly inc = new Float64Array(GRAINS);
  private readonly ph = new Float64Array(GRAINS).fill(1);
  private readonly dph = new Float64Array(GRAINS);
  /** Each grain's fade is sin² of its phase, which is a slowly turning cosine. */
  private readonly sin = new Float64Array(GRAINS);
  private readonly cos = new Float64Array(GRAINS);
  private readonly ds = new Float64Array(GRAINS);
  private readonly dc = new Float64Array(GRAINS);
  private readonly gl = new Float64Array(GRAINS);
  private readonly gr = new Float64Array(GRAINS);
  private readonly noise = new Noise(77);
  private wait = 0;
  l = 0;
  r = 0;
  constructor(private readonly sr: number) {
    this.bufL = new Delay(sr * 5);
    this.bufR = new Delay(sr * 5);
  }
  get grains() {
    return this.ph.reduce((n, p) => n + (p < 1 ? 1 : 0), 0);
  }
  clear() {
    this.bufL.buf.fill(0);
    this.bufR.buf.fill(0);
    this.ph.fill(1);
  }
  private spawn() {
    const g = this.ph.indexOf(1);
    if (g < 0) return;
    const u = () => this.noise.next() * 0.5 + 0.5;
    const dur = this.sr * (0.18 + 0.5 * u());
    const pick = u();
    const ratio = pick < 0.5 ? 1 : pick < 0.82 ? 2 : 0.5;
    // Faster grains must start far enough back that they never overtake the write head.
    this.pos[g] = dur * Math.max(0, ratio - 1) + 8 + this.sr * (0.05 + 3 * u() * u());
    this.inc[g] = 1 - ratio;
    this.ph[g] = 0;
    this.dph[g] = 1 / dur;
    this.sin[g] = 0;
    this.cos[g] = 1;
    this.ds[g] = Math.sin((2 * Math.PI) / dur);
    this.dc[g] = Math.cos((2 * Math.PI) / dur);
    const pan = u();
    const amp = ratio === 2 ? 0.4 : 0.62;
    this.gl[g] = amp * Math.cos((pan * Math.PI) / 2);
    this.gr[g] = amp * Math.sin((pan * Math.PI) / 2);
  }
  process(inL: number, inR: number, density: number) {
    this.bufL.write(inL);
    this.bufR.write(inR);
    if (--this.wait <= 0) {
      this.spawn();
      this.wait = (this.sr / density) * (0.5 + (this.noise.next() * 0.5 + 0.5));
    }
    let l = 0;
    let r = 0;
    for (let g = 0; g < GRAINS; g++) {
      const p = this.ph[g];
      if (p >= 1) continue;
      const s = this.sin[g];
      const c = this.cos[g];
      const e = 0.5 - 0.5 * c;
      this.sin[g] = s * this.dc[g] + c * this.ds[g];
      this.cos[g] = c * this.dc[g] - s * this.ds[g];
      l += this.bufL.read(this.pos[g]) * e * this.gl[g];
      r += this.bufR.read(this.pos[g]) * e * this.gr[g];
      this.pos[g] += this.inc[g];
      const n = p + this.dph[g];
      this.ph[g] = n >= 1 ? 1 : n;
    }
    this.l = l;
    this.r = r;
  }
}

/** Anti-aliased soft saturation (first-order antiderivative method). */
export class Saturator {
  private x1 = 0;
  // The antiderivative where x1 is, at 0.
  private f1 = 1;
  // Antiderivative of x / sqrt(1 + x²).
  process(x: number) {
    const f = Math.sqrt(1 + x * x);
    const d = x - this.x1;
    const m = 0.5 * (x + this.x1);
    const y = Math.abs(d) < 1e-5 ? m / Math.sqrt(1 + m * m) : (f - this.f1) / d;
    this.x1 = x;
    this.f1 = f;
    return y;
  }
}

/** Low cut, slow glue compression, saturation, then a true look-ahead limiter. */
export class Master {
  private readonly satL = new Saturator();
  private readonly satR = new Saturator();
  private lowL = 0;
  private lowR = 0;
  private env = 0;
  private gain = 1;
  private readonly dl: Delay;
  private readonly dr: Delay;
  private readonly look: number;
  private readonly win: Float64Array;
  private readonly q: Float64Array;
  private readonly qv: Float64Array;
  private qh = 0;
  private qt = 0;
  private n = 0;
  private held = 1;
  private sum: number;
  private readonly rel: number;
  static readonly CEILING = 0.89;
  /** How far the output is being turned down right now, as a factor. */
  squeeze = 1;
  l = 0;
  r = 0;
  constructor(private readonly sr: number) {
    this.look = Math.round(sr * 0.0018);
    this.dl = new Delay(this.look + 2);
    this.dr = new Delay(this.look + 2);
    this.win = new Float64Array(this.look).fill(1);
    this.q = new Float64Array(this.look + 1);
    this.qv = new Float64Array(this.look + 1);
    this.sum = this.look;
    this.rel = 1 - Math.exp(-1 / (sr * 0.09));
    this.satL.process(0);
    this.satR.process(0);
  }
  process(inL: number, inR: number) {
    const k = (2 * Math.PI * 24) / this.sr;
    this.lowL += k * (inL - this.lowL);
    this.lowR += k * (inR - this.lowR);
    let l = inL - this.lowL;
    let r = inR - this.lowR;

    const power = 0.5 * (l * l + r * r);
    this.env += (power - this.env) * (power > this.env ? 0.0012 : 0.00012);
    let to = 1;
    // Below -21 dB nothing is turned down, so there is nothing to work out.
    if (this.env > 0.0079) {
      const over = 10 * Math.log10(this.env + 1e-9) + 17;
      const reduce = over <= -4 ? 0 : over < 4 ? ((over + 4) ** 2 / 16) * 0.5 : over * 0.5;
      to = 10 ** (-reduce / 20);
    }
    this.gain += (to - this.gain) * 0.002;
    l = this.satL.process(l * this.gain * 1.35);
    r = this.satR.process(r * this.gain * 1.35);

    // Limiter: windowed minimum of the needed gain, released slowly, then averaged over the look-ahead.
    const peak = Math.max(Math.abs(l), Math.abs(r));
    const need = peak > Master.CEILING ? Master.CEILING / peak : 1;
    const cap = this.look + 1;
    while (this.qh !== this.qt && this.qv[(this.qt + cap - 1) % cap] >= need) this.qt = (this.qt + cap - 1) % cap;
    this.q[this.qt] = this.n;
    this.qv[this.qt] = need;
    this.qt = (this.qt + 1) % cap;
    if (this.q[this.qh] <= this.n - this.look) this.qh = (this.qh + 1) % cap;
    this.held = Math.min(this.qv[this.qh], this.held + (1 - this.held) * this.rel);
    const at = this.n % this.look;
    this.sum += this.held - this.win[at];
    this.win[at] = this.held;
    this.n++;
    this.dl.write(l);
    this.dr.write(r);
    const g = this.sum / this.look;
    this.squeeze = this.gain * g;
    this.l = this.dl.tap(this.look - 1) * g;
    this.r = this.dr.tap(this.look - 1) * g;
  }
}
