import { Cloud, Echo, Ensemble, Master, Noise } from './effects';
import { SOURCES, type Instrument } from './instrument';
import { Reverb } from './reverb';
import { CHUNK, Voice, type Bus, type Kind, type Macros } from './voice';
import { Wavetable } from './wavetable';

export interface Params {
  tone: number;
  motion: number;
  space: number;
  length: number;
  /** How strongly gusts move the sound. */
  wind: number;
  volume: number;
  bpm: number;
  /** Semitones, applied to every voice (MIDI pitch wheel). */
  bend: number;
  /** 1 while the sustain pedal is down. */
  pedal: number;
  /** Added to the audio clock to get wind time, so the gust on screen and in the sound agree. */
  windClock: number;
}

export const DEFAULTS: Params = {
  tone: 0.42, motion: 0.5, space: 0.5, length: 0.5, wind: 0.6, volume: 0.8, bpm: 72, bend: 0, pedal: 0, windClock: 0,
};

export { SOURCES };

/** `at` is in seconds on the engine's clock; anything in the past plays now. `source` says who played it (0, you, if left out). */
export type SynthEvent =
  | { type: 'on'; id: number; kind: Kind; pitch: number; vel: number; timbre: number; x: number; y: number; at?: number; source?: number }
  | { type: 'set'; id: number; pitch?: number; timbre?: number; press?: number; x?: number; y?: number }
  | { type: 'off'; id: number; at?: number }
  | { type: 'rustle'; x: number; energy: number }
  | { type: 'params'; values: Partial<Params> }
  /** How loud each source is let through, 0 to 1. */
  | { type: 'gains'; values: number[] }
  /** Ends what a source still has waiting or sounding. What is heard dies away; what is silenced is cut, so that whoever takes its place does not let it out. */
  | { type: 'drop'; source: number }
  | { type: 'panic' };

/** What the engine is doing right now, for display. Times in seconds, squeeze in dB. */
export interface Inside {
  cutoff: number;
  ring: number;
  grains: number;
  echo: number;
  feedback: number;
  reverb: number;
  squeeze: number;
}

/** State-variable band-pass used for the stem body and the rustle. */
class Band {
  private a = 0;
  private b = 0;
  constructor(public f: number, private readonly q: number) {}
  clear() {
    this.a = this.b = 0;
  }
  process(x: number) {
    this.a += this.f * this.b;
    this.b += this.f * (x - this.a - this.q * this.b);
    return this.b;
  }
}

const decay = (space: number) => 1.5 * 6 ** space;
const feedback = (space: number) => 0.3 + 0.28 * space;

export class Engine implements Instrument<SynthEvent> {
  time = 0;
  readonly voices: Voice[];
  private readonly p: Params = { ...DEFAULTS };
  private readonly s: Params = { ...DEFAULTS };
  private readonly macros: Macros;
  private readonly queue: SynthEvent[] = [];
  private readonly bus: Bus = {
    padL: new Float64Array(CHUNK), padR: new Float64Array(CHUNK), strL: new Float64Array(CHUNK), strR: new Float64Array(CHUNK),
    farL: new Float64Array(CHUNK), farR: new Float64Array(CHUNK), own: new Float64Array(CHUNK),
  };
  private readonly gains = new Float64Array(SOURCES).fill(1);
  private gainsTo = Array<number>(SOURCES).fill(1);
  private readonly owns = Array.from({ length: SOURCES }, () => new Float64Array(CHUNK));
  /** Which sources have a note sounding in this chunk; the others are silent and need no mixing. */
  private readonly heard = new Uint8Array(SOURCES);
  private readonly body: [Band, number][][];
  private readonly ensemble: Ensemble;
  private readonly echo: Echo;
  private readonly cloud: Cloud;
  private readonly reverb: Reverb;
  private readonly master: Master;
  private readonly noise = new Noise(5);
  private readonly rub: Band[];
  private rustleE = 0;
  private rustleX = 0.5;
  private ticks = 0;
  /** 1 down to 0 while a panic fades the echo and reverb out, then they are emptied. */
  private cutting = 0;
  private readonly mixL = new Float64Array(CHUNK);
  private readonly mixR = new Float64Array(CHUNK);

  constructor(readonly sampleRate: number, reverb: BufferSource, private readonly polyphony = 16) {
    const table = new Wavetable();
    // Twice the voices: a whole chord can be stolen at once, each old note fading out as its replacement starts.
    this.voices = Array.from({ length: polyphony * 2 }, (_, i) => new Voice(sampleRate, table, i + 1));
    this.macros = { tone: 0, motion: 0, length: 0, wind: 0, bend: 0 };
    const f = (hz: number) => 2 * Math.sin((Math.PI * hz) / sampleRate);
    this.body = [0, 1].map((ch) => [
      [new Band(f(178 + ch * 5), 0.16), 0.2],
      [new Band(f(412 - ch * 9), 0.12), 0.16],
      [new Band(f(1130 + ch * 24), 0.1), 0.09],
    ]);
    this.rub = [new Band(f(2600), 0.5), new Band(f(4300), 0.45)];
    this.ensemble = new Ensemble(sampleRate);
    this.echo = new Echo(sampleRate);
    this.cloud = new Cloud(sampleRate);
    this.reverb = new Reverb(reverb, sampleRate, CHUNK);
    this.master = new Master(sampleRate);
  }

  send(e: SynthEvent) {
    const at = 'at' in e ? e.at : undefined;
    if (at !== undefined && at > this.time) this.queue.push(e);
    else this.apply(e);
  }

  private apply(e: SynthEvent) {
    switch (e.type) {
      case 'on': {
        const v = this.slot();
        v.source = e.source ?? 0;
        return v.start(e.id, e.kind, e.pitch, e.vel, e.timbre, e.x, e.y, this.time);
      }
      case 'set': {
        const v = this.find(e.id);
        if (!v) return;
        if (e.pitch !== undefined) v.target = e.pitch;
        if (e.timbre !== undefined) v.timbre = e.timbre;
        if (e.press !== undefined) v.press = e.press;
        if (e.x !== undefined) v.x = e.x;
        if (e.y !== undefined) v.y = e.y;
        return;
      }
      case 'off': {
        const v = this.find(e.id);
        if (!v) return;
        // The pedal is for hands and keys; what plays by itself would pile up under it.
        if (this.p.pedal && !v.source && v.kind !== 'swell') v.sustained = true;
        else v.off();
        return;
      }
      case 'rustle':
        this.rustleE = Math.min(1, this.rustleE + e.energy);
        this.rustleX = e.x;
        return;
      case 'params':
        Object.assign(this.p, e.values);
        if (!this.p.pedal) for (const v of this.voices) if (v.sustained) v.off();
        return;
      case 'gains':
        this.gainsTo = e.values;
        return;
      case 'drop':
        this.queue.splice(0, Infinity, ...this.queue.filter((q) => q.type !== 'on' || q.source !== e.source));
        for (const v of this.voices)
          if (v.active && v.source === e.source) {
            if (this.gainsTo[e.source]) v.off();
            else v.dying = true;
          }
        return;
      case 'panic':
        this.queue.length = 0;
        for (const v of this.voices) if (v.active) v.dying = true;
        this.cutting = 1;
    }
  }

  private find(id: number) {
    return this.voices.find((v) => v.active && v.id === id && !v.dying && !v.sustained);
  }

  private slot() {
    let free: Voice | undefined;
    let playing = 0;
    let victim: Voice | undefined;
    // Prefer taking voices already let go, then the quietest.
    const cost = (v: Voice) => (v.released ? 0 : v.sustained ? 10 : 20) + v.level + (this.time - v.born < 0.05 ? 5 : 0);
    for (const v of this.voices) {
      if (!v.active) free ??= v;
      else if (!v.dying) {
        playing++;
        if (!victim || cost(v) < cost(victim)) victim = v;
      }
    }
    if (playing >= this.polyphony && victim) victim.dying = true;
    return free ?? victim ?? this.voices[0];
  }

  /**
   * `layers`, if given, receives waves, strings, halo, echo and reverb on their own, in mono; they add up to the mix.
   * After them, one for each source: its own notes, before the halo, echo and reverb that all of them share.
   */
  process(outL: Float32Array, outR: Float32Array, layers?: Float32Array[]) {
    for (let at = 0; at < outL.length; at += CHUNK) this.chunk(outL, outR, at, Math.min(CHUNK, outL.length - at), layers);
  }

  /** Settings as they are this moment; the filter and strings are the loudest note's. */
  get inside(): Inside {
    const { s } = this;
    const loudest = this.voices.reduce((a, v) => (v.level > a.level ? v : a));
    return {
      cutoff: loudest.cutoff, ring: loudest.ring, grains: s.motion > 0.005 ? this.cloud.grains : 0, echo: this.echo.target / this.sampleRate,
      feedback: feedback(s.space), reverb: decay(s.space), squeeze: 20 * Math.log10(this.master.squeeze),
    };
  }

  private chunk(outL: Float32Array, outR: Float32Array, at: number, n: number, layers?: Float32Array[]) {
    const { s, p, bus, sampleRate: sr } = this;
    for (let i = 0; i < this.queue.length; ) {
      const e = this.queue[i];
      if ('at' in e && e.at !== undefined && e.at > this.time) i++;
      else this.apply(this.queue.splice(i, 1)[0]);
    }

    const k = 1 - Math.exp(-n / (sr * 0.05));
    s.tone += (p.tone - s.tone) * k;
    s.motion += (p.motion - s.motion) * k;
    s.space += (p.space - s.space) * k;
    s.length += (p.length - s.length) * k;
    s.wind += (p.wind - s.wind) * k;
    s.volume += (p.volume - s.volume) * k;
    const quick = 1 - Math.exp(-n / (sr * 0.008));
    s.bend += (p.bend - s.bend) * quick;
    const m = this.macros;
    m.tone = s.tone; m.motion = s.motion; m.length = s.length; m.wind = s.wind;
    m.bend = s.bend;
    if ((this.ticks++ & 63) === 0) {
      this.reverb.set('t60', decay(s.space));
      this.reverb.set('damp', 0.4 - 0.3 * s.tone);
      let t = 45 / p.bpm;
      while (t > 1.9) t /= 2;
      this.echo.target = t * sr;
    }

    bus.padL.fill(0); bus.padR.fill(0); bus.strL.fill(0); bus.strR.fill(0); bus.farL.fill(0); bus.farR.fill(0);
    this.heard.fill(0);
    for (const v of this.voices)
      if (v.active) {
        if (!this.heard[v.source]) this.owns[v.source].fill(0);
        this.heard[v.source] = 1;
        bus.own = this.owns[v.source];
        const gain = this.gains[v.source];
        v.render(bus, n, m, this.time + p.windClock, gain, gain + (this.gainsTo[v.source] - gain) * quick);
      }
    for (let i = 0; i < SOURCES; i++) this.gains[i] += (this.gainsTo[i] - this.gains[i]) * quick;

    const space = s.space;
    const calm = Math.exp(-1 / (sr * 0.07));
    const [bl, br] = this.body;
    for (let i = 0; i < n; i++) {
      let sl = bus.strL[i];
      let sr_ = bus.strR[i];
      const x = sl;
      const y = sr_;
      for (let b = 0; b < 3; b++) {
        sl += bl[b][0].process(x) * bl[b][1];
        sr_ += br[b][0].process(y) * br[b][1];
      }

      // Dry stalks brushing past each other: sparse ticks over a whisper.
      this.rustleE *= calm;
      const e = this.rustleE;
      const tick = this.noise.next() > 1 - e * 0.03 ? this.noise.next() * 1.6 : 0;
      const rub = this.rub[0].process(tick + this.noise.next() * e * 0.12) + this.rub[1].process(tick * 0.7);
      const rl = rub * e * 0.05 * (1 - this.rustleX);
      const rr = rub * e * 0.05 * this.rustleX;

      this.ensemble.process(bus.padL[i], bus.padR[i], 0.55 + 0.35 * s.motion);
      // The speck of noise keeps fading tails out of denormal numbers, which are very slow to compute.
      const floor = this.noise.next() * 1e-9;
      const dryL = this.ensemble.l + sl + rl + floor;
      const dryR = this.ensemble.r + sr_ + rr - floor;

      this.cloud.process(dryL, dryR, 5 + 13 * s.motion);
      const cg = 0.5 * s.motion;
      const cl = this.cloud.l * cg;
      const cr = this.cloud.r * cg;

      const es = 0.1 + 0.4 * space;
      // Sends are taken per voice, so near grass stays close while far grass sits in the room.
      const farL = bus.farL[i] + rl;
      const farR = bus.farR[i] + rr;
      this.echo.process((farL + cl * 0.4) * es, (farR + cr * 0.4) * es, feedback(space));
      const vs = 0.16 + 0.5 * space;
      this.reverb.inL[i] = farL * vs + cl * 0.8 + this.echo.l * 0.45;
      this.reverb.inR[i] = farR * vs + cr * 0.8 + this.echo.r * 0.45;
      this.mixL[i] = dryL + cl * 0.35 + this.echo.l * 0.8;
      this.mixR[i] = dryR + cr * 0.35 + this.echo.r * 0.8;
      if (layers) {
        layers[0][at + i] = this.ensemble.l + this.ensemble.r;
        layers[1][at + i] = sl + sr_ + rl + rr;
        layers[2][at + i] = (cl + cr) * 0.35;
        layers[3][at + i] = (this.echo.l + this.echo.r) * 0.8;
      }
    }

    this.reverb.process(n);
    const cut0 = this.cutting || 1;
    if (this.cutting) this.cutting = Math.max(1e-6, this.cutting - n / (sr * 0.025));
    const cut1 = this.cutting || 1;
    const wet = 0.55 + 0.35 * space;
    const g = s.volume * s.volume * 2.6;
    if (layers) for (let k = 0; k < SOURCES; k++) if (!this.heard[k]) layers[5 + k].fill(0, at, at + n);
    for (let i = 0; i < n; i++) {
      const c = g * (cut0 + ((cut1 - cut0) * (i + 1)) / n);
      this.master.process((this.mixL[i] + this.reverb.outL[i] * wet) * c, (this.mixR[i] + this.reverb.outR[i] * wet) * c);
      outL[at + i] = this.master.l;
      outR[at + i] = this.master.r;
      if (layers) {
        layers[4][at + i] = (this.reverb.outL[i] + this.reverb.outR[i]) * wet;
        for (let k = 0; k < 5; k++) layers[k][at + i] *= c * 0.5;
        for (let k = 0; k < SOURCES; k++) if (this.heard[k]) layers[5 + k][at + i] = this.owns[k][i] * c * 0.5;
      }
    }
    if (this.cutting && this.cutting <= 1e-6) {
      this.echo.clear();
      this.cloud.clear();
      this.reverb.clear();
      for (const side of this.body) for (const [band] of side) band.clear();
      this.cutting = 0;
    }
    this.time += n / sr;
  }
}
