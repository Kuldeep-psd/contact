import { gust } from '../grass/gust';
import { Delay, Noise, softclip } from './effects';
import { FRAMES, SIZE, Wavetable } from './wavetable';

export const CHUNK = 16;

/** hold: a pressed blade. pluck: a blade flicked in passing. swell: a slow tone raised by the wind. */
export type Kind = 'hold' | 'pluck' | 'swell';

/** Live control values shared by every voice. All 0..1 unless noted. */
export interface Macros {
  tone: number;
  motion: number;
  length: number;
  wind: number;
  bend: number;
}

export interface Bus {
  padL: Float64Array;
  padR: Float64Array;
  strL: Float64Array;
  strR: Float64Array;
  /** What goes to the echo and reverb. Far voices send more here and less to the mix. */
  farL: Float64Array;
  farR: Float64Array;
  /** The dry sound again, kept apart for whoever played this note. */
  own: Float64Array;
}

const UNISON = 4;
const DETUNE = [-1, 0.42, -0.36, 1];
const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);

/** One blade: a four-wide wavetable pad and sub into a nonlinear ladder filter, beside a pair of blown, plucked strings. */
export class Voice {
  id = -1;
  active = false;
  released = false;
  sustained = false;
  dying = false;
  born = 0;
  pitch = 60;
  level = 0;
  target = 60;
  timbre = 0.5;
  press = 0;
  /** Place on the field: left to right and near to far, 0..1. */
  x = 0.5;
  y = 0.5;

  kind: Kind = 'hold';
  /** Who played it: 0 you, 1 the wind, 2 and up the trails. */
  source = 0;
  /** For display: the filter's cutoff in Hz, and how long the strings ring in seconds. */
  cutoff = 0;
  ring = 0;
  private vel = 0.7;
  private timbreS = 0.5;
  private pressS = 0;
  private xS = 0.5;
  private yS = 0.5;
  private age = 0;
  private sinceOff = 0;
  private env = 0;
  private attacked = false;
  private gate = 1;
  private fade = 1;
  private bloom = 0;
  private pluckEnv = 0;

  private readonly ph = new Float64Array(UNISON);
  private subPh = 0;
  private readonly drift = new Float64Array(UNISON);
  private lfoA = 0;
  private lfoB = 0;
  private readonly rate: number;

  private readonly lad = new Float64Array(8);
  private G = 0.1;
  private K = 0.4;

  private readonly sl: Delay;
  private readonly sr2: Delay;
  private lpL = 0;
  private lpR = 0;
  private lenL = 100;
  private lenR = 100;
  private burst = 0;
  private burstLen = 1;
  private burstLp = 0;
  private burstK = 0.5;
  private blowL = 0;
  private blowR = 0;
  private readonly bp = new Float64Array(2);

  private readonly noise: Noise;

  constructor(private readonly sr: number, private readonly table: Wavetable, seed: number) {
    this.noise = new Noise(seed * 131 + 7);
    this.rate = 0.09 + 0.05 * (seed % 5);
    this.sl = new Delay(sr / 8);
    this.sr2 = new Delay(sr / 8);
  }

  start(id: number, kind: Kind, pitch: number, vel: number, timbre: number, x: number, y: number, now: number) {
    this.id = id;
    this.kind = kind;
    this.pitch = this.target = pitch;
    this.vel = clamp(vel, 0.02, 1);
    this.timbre = this.timbreS = timbre;
    this.press = this.pressS = 0;
    this.x = this.xS = x;
    this.y = this.yS = y;
    this.active = true;
    this.released = kind === 'pluck';
    this.sustained = this.dying = this.attacked = false;
    this.born = now;
    this.age = this.sinceOff = this.env = this.bloom = this.level = 0;
    this.gate = this.fade = this.pluckEnv = 1;
    for (let i = 0; i < UNISON; i++) this.ph[i] = this.noise.next() * 0.5 + 0.5;
    this.lfoA = this.noise.next() * 3;
    this.lfoB = this.noise.next() * 3;
    this.subPh = 0;
    this.lad.fill(0);
    this.bp.fill(0);
    this.sl.buf.fill(0);
    this.sr2.buf.fill(0);
    this.lpL = this.lpR = this.burstLp = this.blowL = this.blowR = 0;
    this.G = -1;
    const period = this.sr / Voice.hz(pitch);
    this.burst = this.burstLen = Math.max(24, Math.round(period * 1.5));
    this.burstK = 1 - Math.exp((-2 * Math.PI * (500 + 7500 * this.vel ** 1.5 * (0.35 + 0.65 * timbre))) / this.sr);
  }

  off() {
    if (this.released) return;
    this.released = true;
    this.sinceOff = 0;
  }

  static hz(pitch: number) {
    return 440 * 2 ** ((pitch - 69) / 12);
  }

  /** Adds n (<= CHUNK) samples to the bus. */
  render(bus: Bus, n: number, m: Macros, time: number, gain0 = 1, gain1 = 1) {
    const { sr, lad, noise } = this;
    const dt = n / sr;
    const glide = (tau: number) => 1 - Math.exp(-dt / tau);
    this.age += dt;
    this.pitch += (this.target - this.pitch) * glide(0.008);
    this.timbreS += (this.timbre - this.timbreS) * glide(0.03);
    const k40 = glide(0.04);
    this.pressS += (this.press - this.pressS) * k40;

    this.xS += (this.x - this.xS) * k40;
    this.yS += (this.y - this.yS) * k40;
    const wind = gust(this.xS, this.yS, time) * m.wind;
    // Distance softens the dry sound and leaves more of the space around it.
    const far = this.yS;
    const near = 1 - 0.55 * far;
    const toSpace = (0.75 + 0.55 * far) / near;
    const panL = near * Math.cos((0.15 + 0.7 * this.xS) * Math.PI * 0.5) * 1.35;
    const panR = near * Math.sin((0.15 + 0.7 * this.xS) * Math.PI * 0.5) * 1.35;
    const hold = this.kind !== 'pluck';

    // Envelopes. One-pole curves throughout, so nothing steps.
    const env0 = this.env;
    if (this.released && hold) {
      this.sinceOff += dt;
      const tau = (0.16 + 1.5 * m.length * m.length) * (this.kind === 'swell' ? 1.6 : 1);
      this.env -= this.env * glide(tau);
      this.gate -= this.gate * glide(tau * 1.15);
    } else if (hold) {
      this.env += (1 - this.env) * glide(this.kind === 'swell' ? 0.9 : 0.05 + 0.16 * (1 - this.vel));
    } else {
      if (!this.attacked) {
        this.env += (1.05 - this.env) * glide(0.006);
        if (this.env > 0.98) this.attacked = true;
      } else this.env -= this.env * glide(0.18 + 0.7 * m.length);
    }
    this.bloom += (1 - this.bloom) * glide(1.6);
    this.pluckEnv -= this.pluckEnv * glide(0.28 + 0.4 * m.length);
    const fade0 = this.fade * gain0;
    if (this.dying) this.fade = Math.max(0, this.fade - dt / 0.006);

    // A settling blade wobbles; you hear it as a fading vibrato.
    const wobble = Math.exp(-this.age / 0.9) * 0.05 * this.vel + (this.released && hold ? Math.exp(-this.sinceOff / 0.8) * 0.07 : 0);
    const note = this.pitch + m.bend + Math.sin(2 * Math.PI * 4.1 * this.age) * wobble;
    const f0 = Voice.hz(note);

    this.lfoA += dt * this.rate * (0.5 + 1.4 * m.motion);
    this.lfoB += dt * this.rate * 1.618 * (0.5 + 1.4 * m.motion);
    const slow = Math.sin(2 * Math.PI * this.lfoA) * 0.6 + Math.sin(2 * Math.PI * this.lfoB) * 0.4;

    // Timbre: where on the blade, how hard, how long held, and the wind over it.
    const open = this.timbreS * 1.9 + this.pressS * 1.1 + wind * 1.1;
    const pos = clamp(
      0.35 + m.tone * 1.5 + open * 0.75 + this.vel * 0.5 + (hold ? this.bloom * 0.9 * m.motion : 0) + slow * 0.75 * m.motion,
      0,
      FRAMES - 1.001,
    );
    const octaves =
      m.tone * 2.4 + open + this.vel * this.pluckEnv * 1.7 + (hold ? this.bloom * 0.7 * m.motion : 0) + slow * 0.45 * m.motion + ((this.pitch - 60) / 12) * 0.6 - far * 0.7;
    const fc = clamp(230 * 2 ** octaves, 60, Math.min(17000, sr * 0.42));
    this.cutoff = fc;
    const g = Math.tan((Math.PI * fc) / sr);
    const G1 = g / (1 + g);
    const K1 = 0.5 + 0.9 * this.timbreS + 0.5 * this.pressS;
    if (this.G < 0) this.G = G1;
    const dG = (G1 - this.G) / n;
    const dK = (K1 - this.K) / n;
    const drive = 1 + this.vel * 0.5 + this.pressS * 1.4;

    const lod = Wavetable.lod(f0 * 1.01, sr);
    const mip = Math.ceil(lod);
    const mx = 1 - (mip - lod);
    const fr = Math.floor(pos);
    const fx = pos - fr;
    const t = this.table.data;
    const a0 = this.table.offset(fr, mip);
    const b0 = this.table.offset(fr + 1, mip);
    const a1 = this.table.offset(fr, mip + 1);
    const b1 = this.table.offset(fr + 1, mip + 1);
    const wa0 = (1 - fx) * mx;
    const wb0 = fx * mx;
    const wa1 = (1 - fx) * (1 - mx);
    const wb1 = fx * (1 - mx);
    const spread = (3 + 11 * m.motion) / 1200;
    const k700 = glide(0.7);
    for (let i = 0; i < UNISON; i++) this.drift[i] += (noise.next() * 0.004 - this.drift[i]) * k700;
    const inc0 = (f0 * 2 ** (DETUNE[0] * spread + this.drift[0])) / sr;
    const inc1 = (f0 * 2 ** (DETUNE[1] * spread + this.drift[1])) / sr;
    const inc2 = (f0 * 2 ** (DETUNE[2] * spread + this.drift[2])) / sr;
    const inc3 = (f0 * 2 ** (DETUNE[3] * spread + this.drift[3])) / sr;

    const loud = (0.3 + 0.7 * this.vel ** 1.4) * (1 + 0.25 * this.pressS);
    const padAmp = loud * (hold ? 0.2 : 0.1) * (1 - 0.15 * this.timbreS);
    const subAmp = (hold ? 0.36 : 0.12) * (1 - 0.75 * this.timbreS);
    const airy = this.timbreS * 0.55;

    // Strings: tuned loops whose damping is the blade's. Loop-filter delay is compensated to stay in tune.
    const w = (2 * Math.PI * f0) / sr;
    const d = clamp(0.5 - 0.3 * this.vel - 0.18 * this.timbreS - 0.12 * m.tone, 0.03, 0.6) * (1 / (1 + f0 / 1800));
    const lag = Math.atan2(d * Math.sin(w), 1 - d * Math.cos(w)) / w;
    const t60 = (hold ? 4 : 1.3 + 3.4 * m.length) * 2 ** (-(this.pitch - 57) / 22);
    this.ring = t60;
    const loss = 10 ** (-3 / (t60 * f0));
    const toL = sr / (f0 * 1.0009) - 1 - lag;
    const toR = sr / (f0 * 0.9991) - 1 - lag;
    if (this.age <= dt) {
      this.lenL = toL;
      this.lenR = toR;
    }
    const dL = (toL - this.lenL) / n;
    const dR = (toR - this.lenR) / n;
    const blow = Math.sqrt(1 - loss * loss) * (hold ? (0.1 + 0.5 * this.timbreS + 0.8 * wind + 0.5 * this.pressS) * this.env * 0.3 : 0);
    const pluck = (this.kind === 'swell' ? 0.05 : hold ? 0.42 : 0.75) * this.vel;
    const strAmp = loud * 0.6;
    const bw = Math.min(0.9, 2 * Math.sin((Math.PI * Math.min(f0 * 2, sr * 0.2)) / sr));
    const breath = (hold ? 0.009 : 0.004) * (0.25 + this.timbreS + wind * 1.5);

    // Breath is filtered to about three harmonics, so it feeds the note instead of hissing over it.
    const blowK = 1 - Math.exp((-2 * Math.PI * Math.min(9000, f0 * 3)) / sr);

    // The sub is a plain sine, turned step by step from where it stood.
    const subStep = (Math.PI * f0) / sr;
    const subS = Math.sin(subStep);
    const subC = Math.cos(subStep);
    let sin = Math.sin(2 * Math.PI * this.subPh);
    let cos = Math.cos(2 * Math.PI * this.subPh);
    this.subPh = (this.subPh + (f0 * 0.5 * n) / sr) % 1;

    let peak = 0;
    for (let i = 0; i < n; i++) {
      const u = (i + 1) / n;
      const e = env0 + (this.env - env0) * u;
      const fd = fade0 + (this.fade * gain1 - fade0) * u;

      let l = 0;
      let r = 0;
      for (let o = 0; o < UNISON; o++) {
        let p = this.ph[o] + (o === 0 ? inc0 : o === 1 ? inc1 : o === 2 ? inc2 : inc3);
        if (p >= 1) p -= 1;
        this.ph[o] = p;
        const at = p * SIZE;
        const j = at | 0;
        const q = at - j;
        const lo = wa0 * t[a0 + j] + wb0 * t[b0 + j] + wa1 * t[a1 + j] + wb1 * t[b1 + j];
        const hi = wa0 * t[a0 + j + 1] + wb0 * t[b0 + j + 1] + wa1 * t[a1 + j + 1] + wb1 * t[b1 + j + 1];
        const s = lo + (hi - lo) * q;
        if (o < 2) {
          l += s;
          r += s * 0.32;
        } else {
          r += s;
          l += s * 0.32;
        }
      }
      const turned = sin * subC + cos * subS;
      cos = cos * subC - sin * subS;
      sin = turned;
      const sub = sin * subAmp;

      const white = noise.next();
      this.bp[0] += bw * this.bp[1];
      this.bp[1] += bw * (white - this.bp[0] - 0.14 * this.bp[1]);
      const air = this.bp[1] * breath;

      this.G += dG;
      this.K += dK;
      const G = this.G;
      const K = this.K;
      const c = 1 - G;
      const G4 = G * G * G * G;
      const inv = 1 / (1 + K * G4);
      const makeup = 1 + K * 0.45;
      for (let ch = 0; ch < 2; ch++) {
        const z = ch << 2;
        const sg = ((lad[z] * G + lad[z + 1]) * G + lad[z + 2]) * G + lad[z + 3];
        let v = softclip((((ch ? r : l) * 0.5 + sub) * drive * makeup - K * sg * c) * inv);
        let y = 0;
        let two = 0;
        for (let k = 0; k < 4; k++) {
          const h = (v - lad[z + k]) * G;
          y = h + lad[z + k];
          lad[z + k] = y + h;
          v = y;
          if (k === 1) two = y;
        }
        const out = (y + (two - y) * airy) / drive;
        if (ch) r = out;
        else l = out;
      }

      this.blowL += blowK * (white - this.blowL);
      this.blowR += blowK * (noise.next() - this.blowR);
      let ex = blow * this.blowL;
      if (this.burst > 0) {
        this.burst--;
        this.burstLp += this.burstK * (noise.next() - this.burstLp);
        ex += this.burstLp * pluck * Math.sin((Math.PI * this.burst) / this.burstLen);
      }
      this.lenL += dL;
      this.lenR += dR;
      this.lpL = (1 - d) * this.sl.read(this.lenL) + d * this.lpL;
      this.lpR = (1 - d) * this.sr2.read(this.lenR) + d * this.lpR;
      const yl = this.lpL * loss;
      const yr = this.lpR * loss;
      this.sl.write(yl + ex);
      this.sr2.write(yr + ex * 0.92 + blow * (this.blowR - this.blowL * 0.6));

      const pg = padAmp * e * fd;
      const sg2 = strAmp * this.gate * fd;
      const pl = (l + air) * pg * panL;
      const pr = (r + air) * pg * panR;
      const tl = yl * sg2 * panL;
      const tr = yr * sg2 * panR;
      bus.padL[i] += pl;
      bus.padR[i] += pr;
      bus.strL[i] += tl;
      bus.strR[i] += tr;
      bus.own[i] += pl + pr + tl + tr;
      bus.farL[i] += (pl + tl) * toSpace;
      bus.farR[i] += (pr + tr) * toSpace;
      const mag = Math.abs(pl + tl) + Math.abs(pr + tr);
      if (mag > peak) peak = mag;
    }
    this.level += (peak - this.level) * glide(peak > this.level ? 0.01 : 0.12);
    const quiet = this.age > 0.15 && this.released && this.level < 2e-5;
    if (quiet || this.fade <= 0) {
      this.active = false;
      this.level = 0;
      this.id = -1;
    }
  }
}
