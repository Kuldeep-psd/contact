import { Ensemble, Master, Noise } from '../synth/effects';
import { LAYERS, SOURCES, type Instrument, type Sounder } from '../synth/instrument';
import { Reverb } from '../synth/reverb';
import { CHUNK } from '../synth/voice';
import { INK_SOUND, TONES, type InkEvent, type InkParams, type Lie } from './events';

type Start = Extract<InkEvent, { type: 'tone' }>;

/**
 * What each ink is made of: two sines, each bent by a third that runs a whole number of times as fast, so that all they make are harmonics.
 * `bend` and `bend2` are those numbers, `over` is which harmonic the second sine is, `deep` and `deep2` are how far they are bent, `much` is how loud the second is.
 * `rate` is how often a second its colour comes and goes, and `loud` brings them all to one loudness.
 */
const INKS = [
  // Hollow glass, under a high octave.
  { bend: 2, deep: 0.75, over: 4, bend2: 4, deep2: 0.3, much: 0.2, rate: 0.11, loud: 1 },
  // An analogue string.
  { bend: 1, deep: 0.75, over: 3, bend2: 1, deep2: 0.7, much: 0.3, rate: 0.17, loud: 1.36 },
  // Organ drawbars: the first, third and sixth.
  { bend: 2, deep: 0.16, over: 3, bend2: 3, deep2: 0.55, much: 0.42, rate: 0.07, loud: 1.07 },
  // A low clarinet.
  { bend: 2, deep: 1.1, over: 5, bend2: 2, deep2: -0.7, much: 0.22, rate: 0.13, loud: 0.98 },
  // An electric piano's tine that never dies.
  { bend: 4, deep: 0.5, over: 2, bend2: 4, deep2: 0.45, much: 0.42, rate: 0.23, loud: 1.13 },
  // A bowed string.
  { bend: 1, deep: 0.95, over: 5, bend2: 1, deep2: 1.1, much: 0.3, rate: 0.09, loud: 1.42 },
  // Reeds a twelfth apart.
  { bend: 3, deep: 0.6, over: 3, bend2: 2, deep2: 0.5, much: 0.28, rate: 0.19, loud: 1.29 },
  // A wide, dark flute.
  { bend: 1, deep: 0.25, over: 2, bend2: 3, deep2: 0.35, much: 0.42, rate: 0.15, loud: 1.06 },
];

const SIZE = 4096;
const MASK = SIZE - 1;
const TURN = SIZE / (2 * Math.PI);
/** Keeps a bent phase above zero, where `| 0` rounds down. */
const LIFT = SIZE * 64;
const SINE = Float64Array.from({ length: SIZE + 1 }, (_, i) => Math.sin(i / TURN));
/** Voices of one tone when it is all over the water: how far each is out of tune, and where it stands. */
const APART = [0, -1, 0.94, -0.47, 0.53];
const PLACE = [0, -0.8, 0.8, 0.45, -0.45];
const STRANDS = APART.length;
/** How far each slot is out of tune, in semitones: too little to hear, and enough that two inks on one note never stay cancelled. */
const OFF = Array.from({ length: TONES }, (_, slot) => ((slot * 5) % TONES - (TONES - 1) / 2) * 0.0025);
/** Harmonics that the water's noise gathers around, how loudly and how widely, in Hz. */
const STIRRED = [[1, 1, 9], [2, 0.62, 22], [3, 0.36, 42]];
/** Two for each of those, and one that makes the tone shudder. */
const DRIFTS = STIRRED.length * 2 + 1;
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
/** Slides there, and arrives: what only comes nearer and nearer to nothing ends as denormal numbers, which are very slow to compute. */
const near = (x: number, to: number, part: number) => (Math.abs(to - x) < 1e-6 ? to : x + (to - x) * part);
/** How much is left of something this high up, in Hz: less and less above 4 kHz, so that high notes stay round, and nothing from 9 kHz. */
const airy = (f: number) => clamp((9000 - f) / 3000) / (1 + (f / 4000) ** 2);
/** A sine, for phases in steps of the table. */
const sine = (at: number) => {
  const p = at + LIFT, n = p | 0, i = n & MASK;
  return SINE[i] + (SINE[i + 1] - SINE[i]) * (p - n);
};

/** What one chunk of sound is gathered in. */
class Bus {
  /** The mix: what stays as it is, and what goes through the ensemble. */
  readonly nearL = new Float64Array(CHUNK);
  readonly nearR = new Float64Array(CHUNK);
  readonly wideL = new Float64Array(CHUNK);
  readonly wideR = new Float64Array(CHUNK);
  /** Body, blend and stir in mono. */
  readonly parts = [new Float64Array(CHUNK), new Float64Array(CHUNK), new Float64Array(CHUNK)];
  /** One tone: its body on the left and right, and the other two before they are placed. */
  readonly rawL = new Float64Array(CHUNK);
  readonly rawR = new Float64Array(CHUNK);
  readonly blend = new Float64Array(CHUNK);
  readonly stir = new Float64Array(CHUNK);
  clear() {
    this.nearL.fill(0); this.nearR.fill(0); this.wideL.fill(0); this.wideR.fill(0);
    for (const p of this.parts) p.fill(0);
  }
}

/** One ink in the water. Each slot has two, so that a new tone can rise while the last one sinks. */
class Tone implements Sounder {
  active = false;
  id = -1;
  x = 0.5;
  y = 0.5;
  level = 0;
  source = 0;
  pitch = 60;
  /** How loud it is, 0 to 1. */
  loud = 0;
  flow = 0;
  /** How far its first sine is bent now, before its pitch has a say. */
  colour = 0;
  private spread = 0;
  private readonly to = { amount: 0, x: 0.5, high: 0.5, spread: 0, flow: 0 };
  private toLevel = 1;
  private let = 1;
  /** Eased twice, so that it turns no corners. */
  private amount = 0;
  private nearly = 0;
  private env = 0;
  private held = false;
  private fade = 1;
  /** How much of `fade` goes in one chunk. 0 while nobody wants it gone. */
  private cut = 0;
  private chunks = 0;
  /** Where it is in its own slow movement, in radians. */
  private turn = 0;
  private bright = 0;
  private f = 0;
  private soft = 1;

  /** For each voice: where it is in its turn, how fast it goes, how far it has strayed, and how loud it is on each side. */
  private readonly phase = new Float64Array(STRANDS);
  private readonly step = new Float64Array(STRANDS);
  private readonly stray = new Float64Array(STRANDS);
  private readonly left = new Float64Array(STRANDS);
  private readonly right = new Float64Array(STRANDS);
  private readonly share = new Float64Array(STRANDS);
  private deep = 0;
  private deep2 = 0;
  private much = 0;
  private midL = 0;
  private midR = 0;
  private wide = 0;
  /** For each other tone, how loud its mark on this one is, and how far that is bent by either. */
  private readonly mark = new Float64Array(TONES);
  private readonly mine = new Float64Array(TONES);
  private readonly theirs = new Float64Array(TONES);

  /** Slow noises, eased twice. They are worked out once a chunk and drawn as lines between. */
  private readonly half = new Float64Array(DRIFTS);
  private readonly drift = new Float64Array(DRIFTS);
  private readonly narrow = new Float64Array(DRIFTS);
  private readonly even = new Float64Array(DRIFTS);
  private readonly swell = new Float64Array(STIRRED.length * 2);
  private breath = 0;
  private dull = 0;
  private bandA = 0;
  private bandB = 0;
  private band = 0;
  private readonly eases;
  private readonly ink;

  constructor(private readonly sr: number, private readonly slot: number, private readonly noise: Noise) {
    this.ink = INKS[slot % INKS.length];
    this.eases = {
      move: ease(0.045, sr), amount: ease(0.028, sr), allow: ease(0.07, sr), up: ease(0.13, sr), down: ease(0.3, sr),
      stray: 1 - Math.exp((-CHUNK * EVERY) / (sr * 0.7)), dull: 1 - Math.exp((-2 * Math.PI * 1500) / sr),
    };
  }

  /** Sounding, and not on its way out to make room or in a panic. */
  get here() {
    return this.active && !this.cut;
  }

  start(e: Start) {
    this.active = this.held = true;
    this.id = e.id;
    this.pitch = e.pitch;
    this.aim(e);
    this.hand(e);
    this.let = this.toLevel;
    this.x = this.to.x;
    this.y = this.to.high;
    this.spread = this.to.spread;
    this.flow = this.to.flow;
    this.amount = this.nearly = this.to.amount;
    this.env = this.chunks = this.cut = this.loud = this.deep = this.deep2 = this.much = this.midL = this.midR = this.breath = this.dull = this.bandA = this.bandB = 0;
    this.fade = 1;
    this.turn = (this.noise.next() + 1) * Math.PI;
    for (const a of [this.left, this.right, this.stray, this.mark, this.half, this.drift, this.swell]) a.fill(0);
    for (let k = 0; k < STRANDS; k++) this.phase[k] = (this.noise.next() * 0.5 + 0.5) * SIZE;
  }
  /** The same tone, from someone else or after it was let go. */
  hand(e: Start) {
    this.held = true;
    this.source = e.source ?? 0;
    this.toLevel = clamp(e.level ?? 1);
  }
  aim({ amount, x, high, spread, flow }: Lie) {
    const { to } = this;
    to.amount = clamp(amount); to.x = clamp(x); to.high = clamp(high); to.spread = clamp(spread); to.flow = clamp(flow);
  }
  allow(level: number) {
    this.toLevel = clamp(level);
  }
  release() {
    this.held = false;
  }
  /** Is gone after this long, whatever it was doing. */
  end(seconds: number) {
    if (this.active) this.cut = Math.max(this.cut, CHUNK / (this.sr * seconds));
  }

  private tune(bend: number) {
    const { noise, spread, narrow, even } = this;
    const note = this.pitch + bend + OFF[this.slot];
    this.f = hz(note);
    // High notes a little softer, as ears are sharper there.
    this.soft = 10 ** (-Math.max(0, note - 48) / 75);
    // Less out of tune the higher it is, so that the voices drift past each other at much the same pace.
    const apart = 0.015 + 0.1 * spread * 10 ** (-Math.max(0, note - 50) / 90);
    for (let k = 0; k < STRANDS; k++) {
      this.stray[k] += (noise.next() * 2.5 - this.stray[k]) * this.eases.stray;
      this.step[k] = (hz(note + spread * (APART[k] * apart + this.stray[k] * 0.02)) * SIZE) / this.sr;
    }
    for (let n = 0; n < DRIFTS; n++) {
      const width = n < DRIFTS - 1 ? STIRRED[n >> 1][2] * (0.5 + this.flow) : 4;
      narrow[n] = 1 - Math.exp((-2 * Math.PI * width * CHUNK) / this.sr);
      // Brings it back to about 1 in loudness, however narrow it is.
      even[n] = Math.sqrt(12 / narrow[n]);
    }
    this.band = 2 * Math.sin((Math.PI * Math.min(1800, Math.max(450, 2.5 * this.f))) / this.sr);
  }

  /** Slides on by one chunk, before any tone is heard. */
  move(tone: number, bend: number) {
    const { to, eases, ink } = this;
    if (this.chunks++ % EVERY === 0) this.tune(bend);
    this.x = near(this.x, to.x, eases.move);
    this.y = near(this.y, to.high, eases.move);
    this.spread = near(this.spread, to.spread, eases.move);
    this.flow = near(this.flow, to.flow, eases.move);
    this.nearly = near(this.nearly, to.amount, eases.amount);
    this.amount = near(this.amount, this.nearly, eases.amount);
    this.let = near(this.let, this.toLevel, eases.allow);
    // It climbs past one and is stopped there, so that it arrives.
    // What was only touched still gets to swell.
    if (this.held || this.chunks * CHUNK < 0.09 * this.sr) this.env = Math.min(1, this.env + (1.2 - this.env) * eases.up);
    else this.env -= this.env * eases.down;
    this.fade = Math.max(0, this.fade - this.cut);
    const loud = this.amount * (0.4 + 0.6 * this.amount) * this.let * this.env * smooth(this.fade);
    this.loud = loud < QUIET ? 0 : loud;

    this.turn += ((2 * Math.PI * CHUNK) / this.sr) * ink.rate * (1 + 3 * this.flow);
    // Low notes are brighter, to be heard on small speakers, and high ones stay soft.
    this.bright = (0.42 + 0.55 * this.y + 0.9 * (tone - 0.4)) * 10 ** ((55 - this.pitch) / 130);
    if (this.bright < 0.08) this.bright = 0.08;
    const sway = 0.12 + 0.28 * this.spread;
    this.colour = ink.deep * (0.5 + 0.9 * this.bright) * (1 + sway * Math.sin(this.turn)) * airy((1 + ink.bend) * this.f);
  }

  /** `with_` is how much each other tone is in this one, and `colours` what colour they are. */
  render(bus: Bus, own: Float64Array, with_: Float64Array, colours: Float64Array, blend: number, age: number) {
    const { ink, phase, step, left, right, share, mark, mine, theirs, half, drift, narrow, even, swell, noise, f } = this;
    const { rawL, rawR, stir } = bus;
    const marks = bus.blend;
    rawL.fill(0); rawR.fill(0); marks.fill(0); stir.fill(0);

    let mixed = 0;
    for (let b = 0; b < TONES; b++) mixed += with_[b];
    // With many others in it, each has less of a say.
    const say = 1 / (0.6 + 0.8 * mixed);
    const gain = 0.165 * this.loud * this.soft;
    const shudder = 1 + 0.3 * this.flow * Math.max(-1, Math.min(1, drift[DRIFTS - 1] * even[DRIFTS - 1] * 0.6));
    const body = gain * ink.loud * shudder * (1 - 0.25 * this.flow) * (1 - 0.5 * blend * mixed * say);

    // Nothing is bent so far that it would reach the top of what can be heard.
    const reach = 5000 / f;
    const deep0 = this.deep, deep20 = this.deep2, much0 = this.much;
    this.deep = Math.min(this.colour, reach / ink.bend) * TURN;
    const slow = Math.sin(this.turn * 0.73 + 1);
    this.deep2 = Math.min(ink.deep2 * (0.4 + this.bright), reach / ink.bend2) * TURN;
    this.much = ink.much * (0.35 + 1.1 * this.bright) * (1 + (0.2 + 0.35 * this.spread) * slow) * airy(ink.over * f);

    let all = 0;
    for (let k = 0; k < STRANDS; k++) {
      share[k] = k ? 0.7 * smooth(this.spread * 1.6 - (k > 2 ? 0.6 : 0)) : 1;
      all += share[k] * share[k];
    }
    all = body / Math.sqrt(all);
    for (let k = 0; k < STRANDS; k++) {
      const at = clamp(0.5 + 0.8 * (this.x - 0.5) + 0.3 * this.spread * PLACE[k]);
      const l0 = left[k], r0 = right[k];
      const l1 = (left[k] = share[k] * all * Math.sqrt(1 - at));
      const r1 = (right[k] = share[k] * all * Math.sqrt(at));
      if (!l0 && !r0 && !l1 && !r1) continue;
      const dl = (l1 - l0) / CHUNK, dr = (r1 - r0) / CHUNK;
      const dd = (this.deep - deep0) / CHUNK, dd2 = (this.deep2 - deep20) / CHUNK, dm = (this.much - much0) / CHUNK;
      const by = step[k], { bend, over, bend2 } = ink;
      let ph = phase[k], l = l0, r = r0, d = deep0, d2 = deep20, m = much0;
      for (let i = 0; i < CHUNK; i++) {
        const y = sine(ph + d * sine(bend * ph)) + m * sine(over * ph + d2 * sine(bend2 * ph));
        l += dl; r += dr; d += dd; d2 += dd2; m += dm;
        rawL[i] += y * l;
        rawR[i] += y * r;
        ph += by;
        if (ph >= SIZE) ph -= SIZE;
      }
      if (k) phase[k] = ph;
    }

    // Where another ink is mixed in, this note is also heard in a colour neither has alone: the other's upper sine, bent by both.
    // It is made of this note's own harmonics, so it is in tune whatever the other one plays.
    const per = 1.5 * gain * blend * say;
    for (let b = 0; b < TONES; b++) {
      const a0 = mark[b];
      let a1 = per * with_[b];
      if (a1 < QUIET * 0.1) a1 = 0;
      if (!a0 && !a1) continue;
      const other = INKS[b % INKS.length];
      // One swells as the other sinks, like two colours turning around each other.
      const swirl = Math.sin(age * 2 * Math.PI * (ink.rate + other.rate) + b + this.slot) * (b < this.slot ? 1 : -1);
      a1 *= (1 + 0.35 * swirl) * airy(other.over * f);
      const i0 = mine[b], j0 = theirs[b];
      const i1 = (mine[b] = Math.min(this.colour * 0.9, (0.5 * reach) / ink.bend) * TURN);
      const j1 = (theirs[b] = Math.min(colours[b] * (1 + 0.3 * swirl), (0.5 * reach) / other.bend) * TURN);
      const da = (a1 - a0) / CHUNK, di = (i1 - i0) / CHUNK, dj = (j1 - j0) / CHUNK;
      const { over, bend } = other, by = step[0];
      let ph = phase[0], a = a0, d = i0, e = j0;
      for (let i = 0; i < CHUNK; i++) {
        a += da; d += di; e += dj;
        marks[i] += sine(over * ph + d * sine(ink.bend * ph) + e * sine(bend * ph)) * a;
        ph += by;
      }
      mark[b] = a1;
    }

    // The slow noises turn sines into noise that stays around them: the breath of a bow, and never a hiss.
    const rough = gain * this.flow;
    for (let n = 0; n < DRIFTS; n++) {
      half[n] += (noise.next() - half[n]) * narrow[n];
      drift[n] += (half[n] - drift[n]) * narrow[n];
    }
    const breath0 = this.breath;
    this.breath = rough < QUIET * 0.1 ? 0 : rough;
    if (breath0 || this.breath) {
      for (let h = 0; h < STIRRED.length; h++) {
        const [over, strong] = STIRRED[h];
        const size = 0.3 * this.breath * strong * (h ? 0.5 + this.bright : 1) * even[h * 2];
        const s0 = swell[h * 2], c0 = swell[h * 2 + 1];
        const s1 = (swell[h * 2] = drift[h * 2] * size), c1 = (swell[h * 2 + 1] = drift[h * 2 + 1] * size);
        const ds = (s1 - s0) / CHUNK, dc = (c1 - c0) / CHUNK, by = step[0];
        let ph = phase[0], s = s0, c = c0;
        for (let i = 0; i < CHUNK; i++) {
          s += ds; c += dc;
          stir[i] += s * sine(over * ph) + c * sine(over * ph + SIZE / 4);
          ph += by;
        }
      }
      const { band, eases } = this;
      const db = (this.breath - breath0) / CHUNK;
      let g = breath0;
      for (let i = 0; i < CHUNK; i++) {
        g += db;
        this.dull += eases.dull * (noise.next() - this.dull);
        this.bandA += band * this.bandB;
        this.bandB += band * (this.dull * g - this.bandA - 0.9 * this.bandB);
        stir[i] += this.bandB * 0.9;
      }
    }
    phase[0] = (phase[0] + step[0] * CHUNK) % SIZE;

    const at = 0.5 + 0.8 * (this.x - 0.5);
    const l0 = this.midL, r0 = this.midR, w0 = this.wide;
    this.midL = Math.sqrt(1 - at);
    this.midR = Math.sqrt(at);
    this.wide = this.spread;
    const fresh = !l0 && !r0;
    const dl = fresh ? 0 : (this.midL - l0) / CHUNK, dr = fresh ? 0 : (this.midR - r0) / CHUNK, dw = fresh ? 0 : (this.wide - w0) / CHUNK;
    let ml = fresh ? this.midL : l0, mr = fresh ? this.midR : r0, w = fresh ? this.wide : w0;
    const [bodies, blends, stirs] = bus.parts;
    for (let i = 0; i < CHUNK; i++) {
      ml += dl; mr += dr; w += dw;
      const more = marks[i] + stir[i];
      const l = rawL[i] + more * ml, r = rawR[i] + more * mr;
      bus.nearL[i] += l * (1 - w);
      bus.nearR[i] += r * (1 - w);
      bus.wideL[i] += l * w;
      bus.wideR[i] += r * w;
      bodies[i] += rawL[i] + rawR[i];
      blends[i] += marks[i] * (ml + mr);
      stirs[i] += stir[i] * (ml + mr);
      own[i] += l + r;
    }
    this.level = this.loud * 0.3;
    if (!this.fade || (!this.held && this.env < 1e-4)) this.active = false;
  }
}

/** What the engine is doing right now, for display. */
export interface InkInside {
  /** Tones that can be heard. */
  tones: number;
  /** How far the two that are most mixed are, 0 to 1. */
  mixed: number;
  /** How rough the water is where it is roughest, 0 to 1. */
  stirred: number;
  /** Seconds. */
  reverb: number;
}

export class InkEngine implements Instrument<InkEvent> {
  time = 0;
  /** Two for each slot, side by side. */
  readonly voices: Tone[];
  /** How loud each tone is, 0 to 1. */
  readonly detail = new Float32Array(TONES);
  private readonly p: InkParams = { ...INK_SOUND };
  /** Which of its two each slot sounds with now, and what waits until the other is free. */
  private readonly now = new Uint8Array(TONES);
  private readonly next: (Start | undefined)[] = Array.from({ length: TONES });
  private readonly toMix = new Float32Array(TONES * TONES);
  private readonly mix = new Float64Array(TONES * TONES);
  private readonly loud = new Float64Array(TONES);
  private readonly colours = new Float64Array(TONES);
  private readonly with_ = new Float64Array(TONES);
  private readonly bus = new Bus();
  private readonly owns = Array.from({ length: SOURCES }, () => new Float64Array(CHUNK));
  private readonly heard = new Uint8Array(SOURCES);
  private readonly ensemble: Ensemble;
  private readonly reverb: Reverb;
  private readonly master: Master;
  private readonly noise = new Noise(31);
  private readonly slow: number;
  private readonly quick: number;
  private tone = INK_SOUND.tone;
  private blend = INK_SOUND.blend;
  private space = INK_SOUND.space;
  private volume = INK_SOUND.volume;
  private bend = 0;
  private age = 0;
  /** 1 down to 0 while a panic fades the room out. Then it is emptied, and opens again. */
  private room = 1;
  private cutting = false;

  constructor(readonly sampleRate: number, reverb: BufferSource) {
    this.voices = Array.from({ length: TONES * 2 }, (_, i) => new Tone(sampleRate, i >> 1, this.noise));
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

  private at(slot: number) {
    return this.voices[slot * 2 + this.now[slot]];
  }

  /** Lets what waits for a slot begin, or if neither of its two is free, makes room. */
  private begin(slot: number) {
    const next = this.next[slot];
    if (!next) return;
    const other = this.voices[slot * 2 + 1 - this.now[slot]];
    if (other.active) return other.end(0.05);
    this.at(slot).end(0.15);
    other.start(next);
    this.now[slot] = 1 - this.now[slot];
    this.next[slot] = undefined;
  }

  send(e: InkEvent) {
    switch (e.type) {
      case 'tone': {
        const v = this.at(e.tone);
        if (!this.next[e.tone] && v.here && v.id === e.id) {
          v.aim(e);
          v.hand(e);
        } else this.next[e.tone] = { ...e };
        return;
      }
      case 'lie':
        if (this.next[e.tone]) Object.assign(this.next[e.tone]!, { amount: e.amount, x: e.x, high: e.high, spread: e.spread, flow: e.flow });
        else this.at(e.tone).aim(e);
        return;
      case 'mix':
        this.toMix.set(e.values);
        return;
      case 'level':
        if (this.next[e.tone]) this.next[e.tone]!.level = e.level;
        else this.at(e.tone).allow(e.level);
        return;
      case 'let':
        // One that can begin still does, however short the touch. One that must wait is no longer wanted.
        this.begin(e.tone);
        this.next[e.tone] = undefined;
        this.at(e.tone).release();
        return;
      case 'params':
        Object.assign(this.p, e.values);
        if ('space' in e.values || 'tone' in e.values) this.furnish();
        return;
      case 'panic':
        this.next.fill(undefined);
        for (const v of this.voices) v.end(0.02);
        this.cutting = true;
    }
  }

  get inside(): InkInside {
    let [tones, mixed, stirred] = [0, 0, 0];
    for (let a = 0; a < TONES; a++) {
      if (this.loud[a] < 1e-3) continue;
      tones++;
      stirred = Math.max(stirred, this.at(a).flow);
      for (let b = 0; b < a; b++) if (this.loud[b] >= 1e-3) mixed = Math.max(mixed, this.mix[a * TONES + b]);
    }
    return { tones, mixed, stirred, reverb: decay(this.p.space) };
  }

  process(outL: Float32Array, outR: Float32Array, layers?: Float32Array[]) {
    for (let at = 0; at < outL.length; at += CHUNK) this.chunk(outL, outR, at, layers);
    for (let a = 0; a < TONES; a++) this.detail[a] = Math.min(1, this.loud[a]);
  }

  private chunk(outL: Float32Array, outR: Float32Array, at: number, layers?: Float32Array[]) {
    const { p, bus, reverb, master, ensemble, voices, loud, colours, mix, toMix, with_, slow, sampleRate: sr } = this;
    this.tone += (p.tone - this.tone) * slow;
    this.blend += (p.blend - this.blend) * slow;
    this.space += (p.space - this.space) * slow;
    const g0 = loudness(this.volume);
    this.volume += (p.volume - this.volume) * slow;
    const g1 = loudness(this.volume);
    this.bend = Math.abs(p.bend - this.bend) < 1e-3 ? p.bend : this.bend + (p.bend - this.bend) * this.quick;
    this.age += CHUNK / sr;

    for (let a = 0; a < TONES; a++) {
      this.begin(a);
      loud[a] = 0;
      for (let k = a * 2; k < a * 2 + 2; k++)
        if (voices[k].active) {
          voices[k].move(this.tone, this.bend);
          loud[a] += voices[k].loud;
        }
      // The slot's and not the tone's, so that others do not hear one take over from another.
      colours[a] += (this.at(a).colour - colours[a]) * slow;
    }

    bus.clear();
    this.heard.fill(0);
    for (let a = 0; a < TONES; a++) {
      for (let b = 0; b < TONES; b++) {
        const k = a * TONES + b;
        mix[k] = near(mix[k], toMix[k], slow);
        with_[b] = a === b || mix[k] < 1e-4 ? 0 : (mix[k] * loud[b] * 1.2) / (loud[b] + 0.2);
      }
      for (let k = a * 2; k < a * 2 + 2; k++) {
        const v = voices[k];
        if (!v.active) continue;
        if (!this.heard[v.source]) this.owns[v.source].fill(0);
        this.heard[v.source] = 1;
        v.render(bus, this.owns[v.source], with_, colours, this.blend, this.age);
      }
    }

    const room0 = this.room;
    // Longer than the tones take to go, and what the ensemble still holds of them.
    this.room = clamp(room0 + (this.cutting ? -1 : 1) * (CHUNK / (sr * 0.05)));
    const send = (0.16 + 0.44 * this.space) / CHUNK;
    for (let i = 0; i < CHUNK; i++) {
      // Keeps fading tails out of denormal numbers, which are very slow to compute.
      const floor = this.noise.next() * 1e-9;
      ensemble.process(bus.wideL[i] + floor, bus.wideR[i] - floor, 0.55);
      // From here on these hold all that is heard before the room.
      const l = (bus.wideL[i] = ensemble.l + bus.nearL[i]);
      const r = (bus.wideR[i] = ensemble.r + bus.nearR[i]);
      // A tone begun while the room was shut comes into it gently too.
      const open = send * (room0 * (CHUNK - i) + this.room * i);
      reverb.inL[i] = l * open;
      reverb.inR[i] = r * open;
    }
    reverb.process(CHUNK);
    const [body, blend, stir] = bus.parts;
    for (let i = 0; i < CHUNK; i++) {
      const u = (i + 1) / CHUNK;
      const g = g0 + (g1 - g0) * u;
      const room = room0 + (this.room - room0) * u;
      const l = bus.wideL[i] + reverb.outL[i] * room;
      const r = bus.wideR[i] + reverb.outR[i] * room;
      master.process(l * g + 1e-9, r * g + 1e-9);
      outL[at + i] = master.l;
      outR[at + i] = master.r;
      if (layers) {
        const mono = g * 0.5;
        layers[0][at + i] = body[i] * mono;
        layers[1][at + i] = blend[i] * mono;
        layers[2][at + i] = stir[i] * mono;
        // All that is not a tone itself: the ensemble's spread and the reverb.
        layers[3][at + i] = (l + r - body[i] - blend[i] - stir[i]) * mono;
        layers[4][at + i] = 0;
        for (let k = 0; k < SOURCES; k++) layers[LAYERS + k][at + i] = this.heard[k] ? this.owns[k][i] * mono : 0;
      }
    }
    if (!this.room) {
      reverb.clear();
      this.cutting = false;
    }
    this.time += CHUNK / sr;
  }
}
