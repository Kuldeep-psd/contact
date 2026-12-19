import { Master, Noise } from '../synth/effects';
import { LAYERS, SOURCES, type Instrument, type Sounder } from '../synth/instrument';
import { Reverb } from '../synth/reverb';
import { CHUNK } from '../synth/voice';
import { BEADS_SOUND, MATERIALS, type BeadsEvent, type BeadsParams } from './events';

type Hit = Extract<BeadsEvent, { type: 'hit' }>;

/** Hits that can ring at once. The voices beyond are for those still getting out of the way of new ones: in a full beat, two dozen can land together. */
const RINGING = 48;
const VOICES = 80;
/** Hits that can be on their way. */
const QUEUE = 512;
const QUIET = 1e-5;
/** Seconds for a voice to close when its place is needed, or in a panic. */
const CLOSE = 0.008;

interface Make {
  /** Each partial beside the note: frequency, strength, how long it rings. The last is a twin of the first that sits beside it in space. */
  partials: number[][];
  /** Seconds middle C takes to fall by 60 dB, and over how many semitones that halves. */
  last: number;
  halves: number;
  /** Where the highs begin to fall away, in Hz, from the softest and darkest landing to the hardest and brightest. */
  hard: [number, number];
  /** Seconds it takes to land, softest and hardest. */
  land: [number, number];
  /** The sound of contact: its frequency, strength and how long it takes to die away. */
  knock: [number, number, number];
  gain: number;
}

const MAKES: Record<(typeof MATERIALS)[number], Make> = {
  // A marimba's bar is cut so that its second partial is two octaves up. The short partial on the note itself is the thud.
  wood: {
    partials: [[1, 0.7, 1], [1, 0.5, 0.16], [4, 0.34, 0.22], [9.6, 0.1, 0.08], [1, 0, 1], [1, 0, 1]],
    last: 1.1, halves: 20, hard: [450, 5500], land: [0.0045, 0.0016], knock: [230, 3.5, 0.008], gain: 1.5,
  },
  // The same bar in a vibraphone, with the octave of a celesta.
  glass: {
    partials: [[0.9997, 1, 1], [2, 0.12, 0.6], [4, 0.3, 0.3], [6.1, 0.06, 0.14], [10, 0.07, 0.08], [1.0009, 0.35, 0.9]],
    last: 3, halves: 26, hard: [400, 8500], land: [0.0035, 0.0012], knock: [950, 1.5, 0.003], gain: 1.45,
  },
  // Octave and twelfth as tuned into a handpan, and above them a little of the uneven partials of a tine.
  metal: {
    partials: [[0.9996, 1, 1], [2.001, 0.36, 0.65], [2.998, 0.2, 0.5], [5.42, 0.11, 0.18], [8.2, 0.05, 0.1], [1.0011, 0.4, 0.85]],
    last: 4, halves: 26, hard: [400, 9500], land: [0.003, 0.0011], knock: [1200, 1, 0.0025], gain: 1.15,
  },
};
const MAKE = MATERIALS.map((m) => MAKES[m]);
const PARTIALS = 6;
const TWIN = PARTIALS - 1;

const hz = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12);
const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);
/** How much of the way to go in one chunk to arrive with this time constant. */
const ease = (seconds: number, sr: number) => 1 - Math.exp(-CHUNK / (sr * seconds));
const decay = (space: number) => 0.8 * 4.5 ** space;
const loudness = (volume: number) => volume * volume * 2.25;

/** What one chunk of sound is gathered in: the mix, then each material in mono. */
class Bus {
  readonly l = new Float64Array(CHUNK);
  readonly r = new Float64Array(CHUNK);
  readonly made = MATERIALS.map(() => new Float64Array(CHUNK));
  /** One bead before it is placed: itself, and its twin. */
  readonly main = new Float64Array(CHUNK);
  readonly twin = new Float64Array(CHUNK);
  clear() {
    this.l.fill(0);
    this.r.fill(0);
    for (const m of this.made) m.fill(0);
  }
}

/** One landing: the partials it sets ringing, each a point turning and closing in on zero, and the sound of contact. */
class Bead implements Sounder {
  active = false;
  id = -1;
  x = 0.5;
  readonly y = 0.5;
  level = 0;
  source = 0;
  pitch = 60;
  /** Set when pitch and decay have to be worked out again. */
  stale = true;
  damped = false;
  /** Fading out at once, in a panic or to make way. */
  ending = false;
  private fade = 1;
  private material = 0;
  private length = 0;
  /** Where in the chunk it begins. */
  private from = 0;
  /** How far it has landed, 0 to 1, and how much further each sample takes it. */
  private landed = 1;
  private landing = 1;
  private gain = 0;
  private readonly sin = new Float64Array(PARTIALS);
  private readonly cos = new Float64Array(PARTIALS);
  private readonly ds = new Float64Array(PARTIALS);
  private readonly dc = new Float64Array(PARTIALS);
  /** How much of each partial is left from one sample to the next. */
  private readonly keep = new Float64Array(PARTIALS);
  private readonly pan = new Float64Array(4);

  /** Contact: a push, and noise with its highs taken off, under the difference of a slow and a quick decay, through a band-pass. */
  private slow = 0;
  private quick = 0;
  private slowKeep = 0;
  private quickKeep = 0;
  private band = 0;
  private dull = 0;
  private a = 0;
  private b = 0;
  private readonly dulling: number;

  constructor(private readonly sr: number) {
    this.dulling = 1 - Math.exp((-2 * Math.PI * 1800) / sr);
  }

  start(e: Hit, from: number, damped: boolean, level: number, p: BeadsParams, noise: Noise) {
    const { sr, sin, cos, pan } = this;
    const material = clamp(Math.round(e.material), 0, MAKE.length - 1);
    const make = MAKE[material];
    // No two landings are quite alike: how hard, and where on the rod, which changes the balance of the partials but never the pitch.
    const speed = clamp(e.speed * (1 + 0.04 * noise.next()), 0, 1);
    const hard = 0.6 * speed + 0.4 * p.tone;
    const top = make.hard[0] * (make.hard[1] / make.hard[0]) ** hard;
    const f0 = hz(e.pitch);
    // High notes a little softer, as ears are sharper there.
    const loud = 0.16 * make.gain * (0.04 + 0.96 * speed ** 1.4) * 10 ** ((57 - e.pitch) / 130);
    let sum = 0;
    for (let k = 0; k < PARTIALS; k++) {
      const [ratio, strength] = make.partials[k];
      const vary = ratio > 1.5 ? 1 + 0.25 * noise.next() : 1;
      const amp = (loud * strength * vary * (1 + (f0 / top) ** 2)) / (1 + ((f0 * ratio) / top) ** 2);
      // The twin starts a quarter turn behind and catches up, so a note blooms before it fades.
      sin[k] = k === TWIN ? -amp : 0;
      cos[k] = k === TWIN ? 0 : amp;
      sum += amp;
    }
    const [slowest, fastest] = make.land;
    this.landed = 0;
    this.landing = 1 / (sr * slowest * (fastest / slowest) ** hard * (1 + 0.08 * noise.next()));
    const [at, strength, dies] = make.knock;
    this.slow = this.quick = loud * strength * (0.4 + 0.6 * hard) * 3;
    this.slowKeep = Math.exp(-1 / (sr * dies));
    this.quickKeep = Math.exp(-1 / (sr * dies * 0.25));
    this.band = 2 * Math.sin((Math.PI * Math.min(1800, at * (0.8 + 0.5 * hard) + 0.3 * f0)) / sr);
    this.a = this.b = this.dull = 0;

    const x = clamp(e.x, 0, 1);
    for (let side = 0; side < 2; side++) {
      // The twin is the softer of the two, so it stands further out. They change sides from one hit to the next.
      const w = (0.2 + 0.6 * x + (side ? 0.1 : -0.03) * (e.id % 2 ? 1 : -1)) * Math.PI * 0.5;
      pan[side * 2] = Math.cos(w);
      pan[side * 2 + 1] = Math.sin(w);
    }
    this.active = this.stale = true;
    this.ending = false;
    this.fade = 1;
    this.id = e.id;
    this.x = x;
    this.source = e.source ?? 0;
    this.pitch = e.pitch;
    this.material = material;
    this.length = clamp(e.length, 0, 1);
    this.damped = damped;
    this.from = from;
    this.gain = level;
    this.level = sum * level;
  }

  private tune(bend: number, ring: number) {
    const { sr, keep } = this;
    const make = MAKE[this.material];
    if (this.stale) {
      this.stale = false;
      const free = make.last * clamp(2 ** ((60 - this.pitch) / make.halves), 0.4, 2) * 8 ** (ring - 0.45) * 0.6 * 3 ** this.length;
      for (let k = 0; k < PARTIALS; k++) keep[k] = 10 ** ((-3 * (1 / (free * make.partials[k][2]) + (this.damped ? 2.5 : 0))) / sr);
    }
    const f0 = hz(this.pitch + bend);
    for (let k = 0; k < PARTIALS; k++) {
      if (!this.sin[k] && !this.cos[k]) continue;
      const f = f0 * make.partials[k][0];
      // What a bend would take out of range is gone before it can fold back.
      const left = f > sr * 0.45 ? 10 ** (-900 / sr) : keep[k];
      const step = (2 * Math.PI * Math.min(f, sr * 0.45)) / sr;
      this.ds[k] = Math.sin(step) * left;
      this.dc[k] = Math.cos(step) * left;
    }
  }

  /** Adds one chunk to the bus. `level` is how loud its source is let through. */
  render(bus: Bus, own: Float64Array, level: number, bend: number, bending: boolean, ring: number, noise: Noise) {
    const { sin, cos, ds, dc, pan, from } = this;
    const { main, twin, l, r } = bus;
    if (this.stale || bending) this.tune(bend, ring);
    main.fill(0);
    twin.fill(0);
    let sum = 0;
    // Two partials at a time, from both ends, which takes little longer than one. Only the first pair has the twin in it.
    for (let k = 0, j = TWIN; k < j; k++, j--) {
      let s1 = sin[k], c1 = cos[k], s2 = sin[j], c2 = cos[j];
      if (!s1 && !c1 && !s2 && !c2) continue;
      const out = k ? main : twin;
      const ds1 = ds[k], dc1 = dc[k], ds2 = ds[j], dc2 = dc[j];
      for (let i = from; i < CHUNK; i++) {
        main[i] += s1;
        out[i] += s2;
        const t1 = s1 * dc1 + c1 * ds1;
        c1 = c1 * dc1 - s1 * ds1;
        s1 = t1;
        const t2 = s2 * dc2 + c2 * ds2;
        c2 = c2 * dc2 - s2 * ds2;
        s2 = t2;
      }
      const a1 = Math.sqrt(s1 * s1 + c1 * c1), a2 = Math.sqrt(s2 * s2 + c2 * c2);
      if (a1 < QUIET) s1 = c1 = 0;
      if (a2 < QUIET) s2 = c2 = 0;
      sum += a1 + a2;
      sin[k] = s1;
      cos[k] = c1;
      sin[j] = s2;
      cos[j] = c2;
    }
    const touching = this.slow > QUIET;
    if (touching) {
      const { slowKeep, quickKeep, band, dulling } = this;
      for (let i = from; i < CHUNK; i++) {
        this.dull += dulling * (noise.next() - this.dull);
        this.a += band * this.b;
        this.b += band * ((this.dull + 0.25) * (this.slow - this.quick) - this.a - 0.9 * this.b);
        this.slow *= slowKeep;
        this.quick *= quickKeep;
        main[i] += this.b;
      }
    }
    for (let i = from; i < CHUNK && this.landed < 1; i++) {
      this.landed = Math.min(1, this.landed + this.landing);
      const u = this.landed;
      const g = u * u * u * (10 + u * (6 * u - 15));
      main[i] *= g;
      twin[i] *= g;
    }
    this.from = 0;

    if (this.ending) this.fade = Math.max(0, this.fade - CHUNK / (this.sr * CLOSE));
    let g = this.gain;
    this.gain = level * this.fade ** 2 * (3 - 2 * this.fade);
    const dg = (this.gain - g) / CHUNK;
    const ml = pan[0], mr = pan[1], tl = pan[2], tr = pan[3];
    const made = bus.made[this.material];
    for (let i = 0; i < CHUNK; i++) {
      g += dg;
      const a = main[i] * g, b = twin[i] * g;
      const left = a * ml + b * tl;
      const right = a * mr + b * tr;
      l[i] += left;
      r[i] += right;
      made[i] += left + right;
      own[i] += left + right;
    }
    this.level = sum * this.gain;
    if (!this.fade || (sum < QUIET && !touching)) {
      this.active = false;
      this.level = 0;
    }
  }
}

/** What the engine is doing right now, for display. */
export interface BeadsInside {
  /** Beads that can be heard ringing. */
  ringing: number;
  /** Hits a second, over the last few. */
  hits: number;
  /** The lowest note that can be heard, in Hz, or 0. */
  low: number;
  /** Seconds. */
  reverb: number;
}

export class BeadsEngine implements Instrument<BeadsEvent> {
  time = 0;
  readonly voices: Bead[];
  private readonly p: BeadsParams = { ...BEADS_SOUND };
  /** Hits on their way, in no order, and whether each has already been let go of. */
  private readonly queue = new Array<Hit | undefined>(QUEUE).fill(undefined);
  private readonly letGo = new Uint8Array(QUEUE);
  private waiting = 0;
  private readonly bus = new Bus();
  private readonly owns = Array.from({ length: SOURCES }, () => new Float64Array(CHUNK));
  private readonly heard = new Uint8Array(SOURCES);
  private readonly levels = new Float64Array(SOURCES).fill(1);
  private readonly toLevels = new Float64Array(SOURCES).fill(1);
  private readonly reverb: Reverb;
  private readonly master: Master;
  private readonly noise = new Noise(31);
  private readonly slow: number;
  private readonly quick: number;
  private readonly lately: number;
  private readonly cut: number;
  private lowL = 0;
  private lowR = 0;
  private rate = 0;
  private space = BEADS_SOUND.space;
  private volume = BEADS_SOUND.volume;
  private bend = 0;
  /** 1 down to 0 while a panic fades the room out, then it is emptied. */
  private room = 1;
  private cutting = false;

  constructor(readonly sampleRate: number, reverb: BufferSource) {
    this.voices = Array.from({ length: VOICES }, () => new Bead(sampleRate));
    this.reverb = new Reverb(reverb, sampleRate, CHUNK);
    this.master = new Master(sampleRate);
    this.slow = ease(0.05, sampleRate);
    this.quick = ease(0.008, sampleRate);
    this.lately = ease(2, sampleRate);
    this.cut = 1 - Math.exp((-2 * Math.PI * 160) / sampleRate);
    this.furnish();
  }

  private furnish() {
    // Measured, in rooms as small as these this reverb rings about 2.2 times as long as it is told to.
    this.reverb.set('t60', decay(this.p.space) / 2.2);
    this.reverb.set('damp', 0.6 - 0.25 * this.p.tone);
  }

  send(e: BeadsEvent) {
    switch (e.type) {
      case 'hit':
        // shortcut: past 512 on their way, further hits are lost. Raise QUEUE if a page ever plans that far ahead.
        if (this.waiting === QUEUE) return;
        this.letGo[this.waiting] = 0;
        this.queue[this.waiting++] = e;
        return;
      case 'cancel':
        for (let i = this.waiting - 1; i >= 0; i--) if ((this.queue[i]!.source ?? 0) === e.source) this.drop(i);
        return;
      case 'level':
        this.toLevels[e.source] = e.level;
        return;
      case 'damp':
        for (let i = 0; i < this.waiting; i++) if (this.queue[i]!.id === e.id) this.letGo[i] = 1;
        for (const v of this.voices) if (v.active && v.id === e.id) v.damped = v.stale = true;
        return;
      case 'params':
        Object.assign(this.p, e.values);
        if ('ring' in e.values) for (const v of this.voices) v.stale = true;
        if ('space' in e.values || 'tone' in e.values) this.furnish();
        return;
      case 'panic':
        while (this.waiting) this.drop(this.waiting - 1);
        for (const v of this.voices) v.ending = v.active;
        this.cutting = true;
    }
  }

  private drop(i: number) {
    const last = --this.waiting;
    this.queue[i] = this.queue[last];
    this.letGo[i] = this.letGo[last];
    this.queue[last] = undefined;
  }

  /** False when every voice is still closing: then it has to wait a few milliseconds. */
  private land(i: number, from: number) {
    let free: Bead | undefined, quietest: Bead | undefined;
    let ringing = 0;
    for (const v of this.voices) {
      if (!v.active) free = v;
      else if (!v.ending) {
        ringing++;
        if (!quietest || v.level < quietest.level) quietest = v;
      }
    }
    if (!free) return false;
    if (ringing >= RINGING) quietest!.ending = true;
    const e = this.queue[i]!;
    free.start(e, from, !!this.letGo[i], this.levels[e.source ?? 0], this.p, this.noise);
    this.rate += 0.5;
    return true;
  }

  get inside(): BeadsInside {
    let [ringing, low] = [0, Infinity];
    for (const v of this.voices)
      if (v.active && v.level > 1e-4) {
        ringing++;
        low = Math.min(low, v.pitch);
      }
    return { ringing, hits: this.rate, low: ringing ? hz(low + this.bend) : 0, reverb: decay(this.p.space) };
  }

  process(outL: Float32Array, outR: Float32Array, layers?: Float32Array[]) {
    for (let at = 0; at < outL.length; at += CHUNK) this.chunk(outL, outR, at, layers);
  }

  private chunk(outL: Float32Array, outR: Float32Array, at: number, layers?: Float32Array[]) {
    const { p, bus, reverb, master, levels, toLevels, sampleRate: sr } = this;
    this.rate -= this.rate * this.lately;
    for (let i = 0; i < this.waiting; ) {
      const from = Math.round((this.queue[i]!.time - this.time) * sr);
      if (from < CHUNK && this.land(i, Math.max(0, from))) this.drop(i);
      else i++;
    }

    this.space += (p.space - this.space) * this.slow;
    const g0 = loudness(this.volume);
    this.volume += (p.volume - this.volume) * this.slow;
    const g1 = loudness(this.volume);
    const bend = this.bend;
    this.bend = Math.abs(p.bend - bend) < 1e-3 ? p.bend : bend + (p.bend - bend) * this.quick;
    for (let k = 0; k < SOURCES; k++) levels[k] = Math.abs(toLevels[k] - levels[k]) < 1e-5 ? toLevels[k] : levels[k] + (toLevels[k] - levels[k]) * this.slow;

    bus.clear();
    this.heard.fill(0);
    for (const v of this.voices)
      if (v.active) {
        if (!this.heard[v.source]) this.owns[v.source].fill(0);
        this.heard[v.source] = 1;
        v.render(bus, this.owns[v.source], levels[v.source], this.bend, this.bend !== bend, p.ring, this.noise);
      }

    const send = 0.2 + 0.9 * this.space;
    for (let i = 0; i < CHUNK; i++) {
      // The speck of noise keeps fading tails out of denormal numbers, which are very slow to compute.
      const floor = this.noise.next() * 1e-9;
      // Lows stay out of the room, so that a beat stays clear in it.
      this.lowL += this.cut * (bus.l[i] + floor - this.lowL);
      this.lowR += this.cut * (bus.r[i] - floor - this.lowR);
      reverb.inL[i] = (bus.l[i] - this.lowL) * send + floor;
      reverb.inR[i] = (bus.r[i] - this.lowR) * send - floor;
    }
    reverb.process(CHUNK);
    const room0 = this.room;
    if (this.cutting) this.room = Math.max(0, room0 - CHUNK / (sr * 0.03));
    for (let i = 0; i < CHUNK; i++) {
      const u = (i + 1) / CHUNK;
      const g = g0 + (g1 - g0) * u;
      const room = room0 + (this.room - room0) * u;
      const wetL = reverb.outL[i] * room;
      const wetR = reverb.outR[i] * room;
      master.process((bus.l[i] + wetL) * g + 1e-9, (bus.r[i] + wetR) * g + 1e-9);
      outL[at + i] = master.l;
      outR[at + i] = master.r;
      if (layers) {
        const mono = g * 0.5;
        for (let k = 0; k < MATERIALS.length; k++) layers[k][at + i] = bus.made[k][i] * mono;
        layers[3][at + i] = (wetL + wetR) * mono;
        layers[4][at + i] = 0;
        for (let k = 0; k < SOURCES; k++) layers[LAYERS + k][at + i] = this.heard[k] ? this.owns[k][i] * mono : 0;
      }
    }
    if (!this.room) {
      reverb.clear();
      this.room = 1;
      this.cutting = false;
    }
    this.time += CHUNK / sr;
  }
}
