import { Ensemble, Master, Noise } from '../synth/effects';
import { LAYERS, SOURCES, type Instrument, type Sounder } from '../synth/instrument';
import { Reverb } from '../synth/reverb';
import { CHUNK } from '../synth/voice';
import { GROUPS, NOTES, SILK_SOUND, type SilkEvent, type SilkParams } from './events';

type Start = Extract<SilkEvent, { type: 'chord' }>;

const SIZE = 2048;
/** A voice's shape depends on its pitch: the mouth stays the same while the note moves. One shape serves three semitones. */
const LOWEST = 20;
const ZONES = 32;
const ZONE = 3;
/** The resonances of a mouth, as frequency, width and strength. */
const OO = [[330, 130, 1], [780, 170, 0.3], [2400, 400, 0.02]];
const AH = [[680, 200, 1], [1150, 240, 0.6], [2700, 500, 0.12], [3500, 600, 0.06]];
const QUIET = 1e-5;
/** Chunks between one working out of the pitches and the next. */
const EVERY = 8;

const hz = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12);
const clamp = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (x: number) => clamp(x) ** 2 * (3 - 2 * clamp(x));
/** How much of the way to go in one chunk to arrive with this time constant. */
const ease = (seconds: number, sr: number) => 1 - Math.exp(-CHUNK / (sr * seconds));
const decay = (space: number) => 1.2 * 5 ** space;
const loudness = (volume: number) => volume * volume * 2.6;
/** How much of each note is heard when the cloth is drawn this far. */
const opened = (k: number, pull: number) => smooth((pull * 1.1 + 0.3 - k * 0.21) / 0.28);

/** One turn of a sung note for every zone and both vowels, with nothing above 7 kHz in it. */
function voices() {
  const rnd = new Noise(5);
  // Scattered starts keep the peaks low. The same for both vowels, so that one melts into the other.
  const starts = Array.from({ length: 200 }, () => rnd.next() * Math.PI);
  const mouth = (shape: number[][], f: number) => shape.reduce((s, [at, width, g]) => s + g / Math.sqrt(1 + ((f - at) / width) ** 2), 0.02);
  return Array.from({ length: ZONES }, (_, zone) => {
    const f0 = hz(LOWEST + (zone + 0.5) * ZONE);
    const pair = [new Float32Array(SIZE + 1), new Float32Array(SIZE + 1)];
    const sums = [0, 0];
    for (let k = 1; k < 200 && k * f0 < 7000; k++) {
      const amps = [OO, AH].map((shape) => (mouth(shape, k * f0) * k ** -0.75) / (1 + (k * f0 / 3800) ** 4));
      amps.forEach((a, i) => (sums[i] += a * a));
      const [ds, dc] = [Math.sin((2 * Math.PI * k) / SIZE), Math.cos((2 * Math.PI * k) / SIZE)];
      let [s, c] = [Math.sin(starts[k]), Math.cos(starts[k])];
      for (let i = 0; i <= SIZE; i++) {
        pair[0][i] += s * amps[0];
        pair[1][i] += s * amps[1];
        const t = s * dc + c * ds;
        c = c * dc - s * ds;
        s = t;
      }
    }
    // Equally strong, whatever the note.
    pair.forEach((table, i) => table.forEach((v, at) => (table[at] = v / Math.sqrt(sums[i]))));
    return pair;
  });
}

/** What one chunk of sound is gathered in: the mix, then its parts in mono. */
class Bus {
  readonly l = new Float64Array(CHUNK);
  readonly r = new Float64Array(CHUNK);
  readonly parts = [new Float64Array(CHUNK), new Float64Array(CHUNK), new Float64Array(CHUNK)];
  /** One chord before it is placed: each part, its left voice and its right one. */
  readonly raw = Array.from({ length: 6 }, () => new Float64Array(CHUNK));
  clear() {
    this.l.fill(0);
    this.r.fill(0);
    for (const p of this.parts) p.fill(0);
  }
}

/** One chord: up to five sung notes, each of two voices that never quite agree. */
class Choir implements Sounder {
  active = false;
  id = -1;
  x = 0.5;
  y = 0.3;
  level = 0;
  source = 0;
  pitch = 60;
  pull = 0;
  open = 0;
  /** Where it is all going. */
  toX = 0.5;
  toPull = 0;
  toOpen = 0;
  toLevel = 1;
  private let = 1;
  private env = 0;
  private held = false;
  /** Seconds it has been sounding. */
  private age = 0;
  private pitches: number[] = [];
  private next?: Start;
  private fade = 1;
  private readonly amp = new Float64Array(NOTES);
  /** For each note, its two voices: where they are in the turn, and how far out of tune they have wandered. */
  private readonly phase = new Float64Array(NOTES * 2);
  private readonly stray = new Float64Array(NOTES * 2);
  private readonly pan = new Float64Array(4);
  /** Worked out once every few chunks, since nothing can hear it sooner: how fast each voice turns, and each note's shape and strength. */
  private readonly step = new Float64Array(NOTES * 2);
  private readonly zone = new Uint8Array(NOTES);
  private readonly soft = new Float64Array(NOTES);
  private chunks = 0;
  private readonly eases;

  constructor(private readonly sr: number, private readonly tables: Float32Array[][], private readonly noise: Noise) {
    this.eases = { move: ease(0.045, sr), allow: ease(0.07, sr), stray: 1 - Math.exp((-CHUNK * EVERY) / (sr * 0.5)) };
  }

  private tune(bend: number) {
    const slow = smooth((this.age - 0.5) / 1.2);
    for (let k = 0; k < this.pitches.length; k++) {
      const note = this.pitches[k] + bend;
      // By the note itself and not the bend, as changing shape while it sounds would tick.
      this.zone[k] = Math.max(0, Math.min(ZONES - 1, Math.floor((this.pitches[k] - LOWEST) / ZONE)));
      // High notes a little softer, as ears are sharper there.
      this.soft[k] = 10 ** (-Math.max(0, note - 50) / 85);
      for (let side = 0; side < 2; side++) {
        const at = k * 2 + side;
        this.stray[at] += (this.noise.next() * 2.6 - this.stray[at]) * this.eases.stray;
        // Vibrato comes in once the note has settled, at each voice's own pace.
        const vib = 0.05 * slow * Math.sin(this.age * 2 * Math.PI * (4.6 + 0.23 * at) + at * 2);
        this.step[at] = (hz(note + (side ? 0.045 : -0.045) + this.stray[at] * 0.1 + vib) * SIZE) / this.sr;
      }
    }
  }

  start(e: Start) {
    if (this.active) {
      if (e.id === this.id && this.held && !this.next) {
        this.source = e.source ?? 0;
        this.aim(e);
        this.toLevel = e.level ?? 1;
        return;
      }
      // Gets out of the way first.
      this.next = e;
      return;
    }
    this.active = this.held = true;
    this.id = e.id;
    this.source = e.source ?? 0;
    this.pitches = e.pitches.slice(0, NOTES);
    this.pitch = Math.min(...this.pitches);
    this.aim(e);
    this.x = this.toX;
    this.pull = this.toPull;
    this.open = this.toOpen;
    this.let = this.toLevel = e.level ?? 1;
    this.env = this.age = this.chunks = 0;
    this.fade = 1;
    this.pan.fill(-1);
    this.amp.fill(0);
    for (let i = 0; i < NOTES * 2; i++) {
      this.phase[i] = (this.noise.next() * 0.5 + 0.5) * SIZE;
      this.stray[i] = 0;
    }
  }
  aim({ pull, open, x }: { pull: number; open: number; x: number }) {
    if (this.next) return void Object.assign(this.next, { pull, open, x });
    [this.toPull, this.toOpen, this.toX] = [clamp(pull), clamp(open), clamp(x)];
  }
  /** Lets go. What was only touched still gets to swell. */
  release() {
    this.held = false;
    // Never begun, and no longer wanted.
    if (this.next) this.next = undefined;
  }
  allow(level: number) {
    if (this.next) this.next.level = level;
    else this.toLevel = level;
  }
  end() {
    this.next = undefined;
    this.held = false;
    this.cut = this.active;
  }
  private cut = false;

  render(bus: Bus, own: Float64Array, p: SilkParams, bend: number) {
    const { sr, amp, phase, pan, tables } = this;
    const { move, allow } = this.eases;
    if (this.chunks++ % EVERY === 0) this.tune(bend);
    this.age += CHUNK / sr;
    this.x += (this.toX - this.x) * move;
    this.pull += (this.toPull - this.pull) * move;
    this.open += (this.toOpen - this.open) * move;
    this.let += (this.toLevel - this.let) * allow;
    if (this.toLevel === 0 && this.let < 1e-4) this.let = 0;
    const up = 0.035 * 22 ** p.swell;
    // It climbs past one and is stopped there, so that it arrives.
    if (this.held || this.age < 0.12 + 1.4 * up) this.env = Math.min(1, this.env + (1.25 - this.env) * ease(up, sr));
    else this.env -= this.env * ease(0.22 * 9 ** p.swell, sr);
    if (this.next || this.cut) this.fade = Math.max(0, this.fade - CHUNK / (sr * 0.02));

    const open = clamp(0.15 + this.open * 0.75 + (p.tone - 0.4) * 0.7);
    const gain = 0.085 * this.env * this.let * this.fade ** 2 * (3 - 2 * this.fade) * (0.45 + 0.55 * this.pull);
    const wide = [0.5 + 0.55 * (this.x - 0.5) - 0.2, 0.5 + 0.55 * (this.x - 0.5) + 0.2];
    const now = wide.flatMap((w) => [Math.cos((w * Math.PI) / 2), Math.sin((w * Math.PI) / 2)]);
    if (pan[0] < 0) pan.set(now);
    let sum = 0;
    /** Which parts have a note in them, as bits. */
    let used = 0;
    for (let k = 0; k < this.pitches.length; k++) {
      const to = gain * (this.pitches.length === 1 ? 1.5 : opened(k, this.pull)) * this.soft[k];
      const from = amp[k];
      const a1 = from + (to - from) * 0.12;
      amp[k] = a1 < QUIET && !to ? 0 : a1;
      sum += amp[k];
      if (!from && !amp[k]) continue;
      const [oo, ah] = tables[this.zone[k]];
      const part = this.pitches.length === 1 ? 1 : k >> 1;
      if (!(used & (1 << part))) {
        used |= 1 << part;
        bus.raw[part * 2].fill(0);
        bus.raw[part * 2 + 1].fill(0);
      }
      const da = (amp[k] - from) / CHUNK;
      for (let side = 0; side < 2; side++) {
        const at = k * 2 + side;
        const step = this.step[at];
        const out = bus.raw[part * 2 + side];
        let ph = phase[at];
        let a = from;
        for (let i = 0; i < CHUNK; i++) {
          const n = ph | 0, f = ph - n;
          const d = oo[n], b = ah[n];
          const dark = d + (oo[n + 1] - d) * f;
          out[i] += (dark + (b + (ah[n + 1] - b) * f - dark) * open) * a;
          a += da;
          ph += step;
          if (ph >= SIZE) ph -= SIZE;
        }
        phase[at] = ph;
      }
    }
    for (let part = 0; part < 3; part++) {
      if (!(used & (1 << part))) continue;
      const [a, b, mono] = [bus.raw[part * 2], bus.raw[part * 2 + 1], bus.parts[part]];
      let al = pan[0], ar = pan[1], bl = pan[2], br = pan[3];
      const dal = (now[0] - al) / CHUNK, dar = (now[1] - ar) / CHUNK, dbl = (now[2] - bl) / CHUNK, dbr = (now[3] - br) / CHUNK;
      for (let i = 0; i < CHUNK; i++) {
        const l = a[i] * al + b[i] * bl, r = a[i] * ar + b[i] * br;
        bus.l[i] += l;
        bus.r[i] += r;
        mono[i] += l + r;
        own[i] += l + r;
        al += dal; ar += dar; bl += dbl; br += dbr;
      }
    }
    pan.set(now);
    this.level = sum;
    if (!this.fade || (!this.held && this.env < 2e-4)) {
      this.active = this.cut = false;
      this.level = 0;
      const { next } = this;
      this.next = undefined;
      if (next) this.start(next);
    }
  }
}

/** What the engine is doing right now, for display. */
export interface SilkInside {
  /** The lowest note, in Hz, or 0. */
  low: number;
  /** Notes that can be heard. */
  notes: number;
  /** How open the widest vowel is, 0 to 1. */
  open: number;
  /** Seconds. */
  reverb: number;
}

export class SilkEngine implements Instrument<SilkEvent> {
  time = 0;
  readonly voices: Choir[];
  /** How loud each chord is, about 1 at most. */
  readonly detail = new Float32Array(GROUPS);
  private readonly p: SilkParams = { ...SILK_SOUND };
  private readonly bus = new Bus();
  private readonly owns = Array.from({ length: SOURCES }, () => new Float64Array(CHUNK));
  private readonly heard = new Uint8Array(SOURCES);
  private readonly ensemble: Ensemble;
  private readonly reverb: Reverb;
  private readonly master: Master;
  private readonly noise = new Noise(23);
  private readonly slow: number;
  private readonly quick: number;
  private space = SILK_SOUND.space;
  private volume = SILK_SOUND.volume;
  private bend = 0;
  /** 1 down to 0 while a panic fades the room out, then it is emptied. */
  private room = 1;
  private cutting = false;

  constructor(readonly sampleRate: number, reverb: BufferSource) {
    const tables = voices();
    this.voices = Array.from({ length: GROUPS }, () => new Choir(sampleRate, tables, this.noise));
    this.ensemble = new Ensemble(sampleRate);
    this.reverb = new Reverb(reverb, sampleRate, CHUNK);
    this.master = new Master(sampleRate);
    this.slow = ease(0.05, sampleRate);
    this.quick = ease(0.008, sampleRate);
    this.furnish();
  }

  private furnish() {
    // Measured, this reverb rings about 1.75 times as long as it is told to.
    this.reverb.set('t60', decay(this.p.space) / 1.75);
    this.reverb.set('damp', 0.6 - 0.25 * this.p.tone);
  }

  send(e: SilkEvent) {
    switch (e.type) {
      case 'chord':
        this.voices[e.group].start({ ...e });
        return;
      case 'pull':
        this.voices[e.group].aim(e);
        return;
      case 'level':
        this.voices[e.group].allow(e.level);
        return;
      case 'let':
        this.voices[e.group].release();
        return;
      case 'params':
        Object.assign(this.p, e.values);
        if ('space' in e.values || 'tone' in e.values) this.furnish();
        return;
      case 'panic':
        for (const v of this.voices) v.end();
        this.cutting = true;
    }
  }

  get inside(): SilkInside {
    const on = this.voices.filter((v) => v.active && v.level > 1e-4);
    return {
      low: on.length ? hz(Math.min(...on.map((v) => v.pitch)) + this.bend) : 0,
      notes: on.length, open: Math.max(0, ...on.map((v) => v.open)), reverb: decay(this.p.space),
    };
  }

  process(outL: Float32Array, outR: Float32Array, layers?: Float32Array[]) {
    for (let at = 0; at < outL.length; at += CHUNK) this.chunk(outL, outR, at, layers);
    this.voices.forEach((v, i) => (this.detail[i] = Math.min(1, v.level * 4)));
  }

  private chunk(outL: Float32Array, outR: Float32Array, at: number, layers?: Float32Array[]) {
    const { p, bus, reverb, master, ensemble, sampleRate: sr } = this;
    this.space += (p.space - this.space) * this.slow;
    const g0 = loudness(this.volume);
    this.volume += (p.volume - this.volume) * this.slow;
    const g1 = loudness(this.volume);
    this.bend = Math.abs(p.bend - this.bend) < 1e-3 ? p.bend : this.bend + (p.bend - this.bend) * this.quick;

    bus.clear();
    this.heard.fill(0);
    for (const v of this.voices)
      if (v.active) {
        if (!this.heard[v.source]) this.owns[v.source].fill(0);
        this.heard[v.source] = 1;
        v.render(bus, this.owns[v.source], p, this.bend);
      }

    const send = 0.16 + 0.44 * this.space;
    for (let i = 0; i < CHUNK; i++) {
      // Keeps fading tails out of denormal numbers, which are very slow to compute.
      const floor = this.noise.next() * 1e-9;
      ensemble.process(bus.l[i] + floor, bus.r[i] - floor, 0.55);
      // From here on these hold what the ensemble made of them.
      reverb.inL[i] = ensemble.l * send;
      reverb.inR[i] = ensemble.r * send;
      bus.l[i] = ensemble.l;
      bus.r[i] = ensemble.r;
    }
    reverb.process(CHUNK);
    const room0 = this.room;
    if (this.cutting) this.room = Math.max(0, room0 - CHUNK / (sr * 0.03));
    for (let i = 0; i < CHUNK; i++) {
      const u = (i + 1) / CHUNK;
      const g = g0 + (g1 - g0) * u;
      const room = room0 + (this.room - room0) * u;
      const l = bus.l[i] + reverb.outL[i] * room;
      const r = bus.r[i] + reverb.outR[i] * room;
      master.process(l * g + 1e-9, r * g + 1e-9);
      outL[at + i] = master.l;
      outR[at + i] = master.r;
      if (layers) {
        const mono = g * 0.5;
        const [low, middle, top] = bus.parts;
        layers[0][at + i] = low[i] * mono;
        layers[1][at + i] = middle[i] * mono;
        layers[2][at + i] = top[i] * mono;
        // All that is not a voice itself: the ensemble's spread and the reverb.
        layers[3][at + i] = (l + r - low[i] - middle[i] - top[i]) * mono;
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
