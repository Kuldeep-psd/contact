import { Master, Noise, softclip } from '../synth/effects';
import { LAYERS, SOURCES, type Instrument, type Sounder } from '../synth/instrument';
import { Reverb } from '../synth/reverb';
import { CHUNK } from '../synth/voice';
import { STRINGS, WIRE_SOUND, type WireEvent, type WireParams, WIRES } from './events';

type Pluck = Extract<WireEvent, { type: 'pluck' }>;
type Pulse = Extract<WireEvent, { type: 'pulse' }>;

/** Samples a string can hold: enough for the lowest note there is, bent down. */
const SIZE = 4096;
const MASK = SIZE - 1;
/** Plucks and pulses that can be on their way. */
const QUEUE = 256;
const QUIET = 1e-5;
/** Times faster the amp is worked out than it is heard, so that what breaking up adds above hearing never folds back down. */
const OVER = 4;
/** How far a magnet lets a string swing, and how far feedback lets the harmonic it blooms into. */
const SING = 0.1;
const BLOOM = 0.05;
/** Where the pickup is, as a part of a string's length from its end: near the bridge, so bright and a little nasal. */
const PICKUP = 0.13;
/**
 * Each of the two passes that make steel a little stiff: higher partials run a little sharp, as they do on a real string.
 * Short strings get less, as in a period of a few dozen samples the same pass would stretch them far more than steel does.
 */
const STIFF = -0.22;
/** Seconds for the amp's sound to come back to the wires. */
const AIR = 0.004;
/** Seconds for a string to fall quiet when its place is needed, or in a panic. */
const CLOSE = 0.008;
/** How far each way of striking holds the string still: a palm at the bridge, or the whole hand across it. */
const MUTE = [0, 0.78, 1, 0];
/** Semitones under its note a glass slide starts, and seconds it takes to glide most of the way up. */
const SLIDE = -2;
const GLIDE = 0.035;

/**
 * How each instrument's strings behave, against the electric's: how long they ring, how soon they lose their highs, how
 * stiff they are, where they are heard from and how much of the wave coming back from there is taken away, how broad the
 * pluck is (a fingertip is broader than a pick), how hard a pluck knocks the body, and how far the string's swing
 * shortens it on its bridge.
 */
const VOICES = [
  { ring: 1, dark: 1, stiff: 1, pickup: PICKUP, comb: 0.8, finger: 1, knock: 0, jawari: 0, loss: 0, soft: [0, 0], twin: 0, sooner: 1, beat: 0, start: 0 },
  // Bronze on spruce: heard from the pull on its bridge, which falls away above the note, its highs dying long before it; plucked
  // with the flesh of a finger, softer the gentler; and each pluck knocks the box.
  { ring: 1, dark: 1, stiff: 0.8, pickup: PICKUP, comb: 0, finger: 0.3, knock: 1, jawari: 0, loss: 1.2e-6, soft: [1200, 6000], twin: 0.9, sooner: 0.25, beat: 0.15, start: 0.07 },
  // Steel over a broad, flat bridge it grazes as it swings, struck with a wire plectrum: it rings long, and buzzes.
  { ring: 1.25, dark: 1, stiff: 1.1, pickup: PICKUP, comb: 0, finger: 0.2, knock: 0, jawari: 1, loss: 0.5e-6, soft: [1500, 7000], twin: 0.6, sooner: 0.35, beat: 0.1, start: -0.18 },
] as const;
/**
 * Where a sitar's bridge stands, as part of how far its string swung when last struck (which is forgotten over some seconds),
 * and how much of its grazing is heard as buzz.
 */
const BRIDGE = 0.15;
/** How soon a pluck's first sharpness, or a sitar's lean up into its note, is gone. */
const SETTLE = 0.06;
/** Above this, a wooden instrument is squeezed gently, as a good recording is: at 2 to 1, taken in in 5 ms, let go in 250. */
const GLUE = 0.8;
const GLUE_IN = 1 - Math.exp(-1 / (48000 * 0.005));
const GLUE_OUT = 1 - Math.exp(-1 / (48000 * 0.25));
const BUZZ = 2.2;

const hz = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12);
const clamp = (x: number, lo = 0, hi = 1) => (x < lo ? lo : x > hi ? hi : x);
/** How much of the way to go in one chunk to arrive with this time constant. */
const ease = (seconds: number, sr: number) => 1 - Math.exp(-CHUNK / (sr * seconds));
const decay = (space: number) => 1.5 * 6 ** space;
const loudness = (volume: number) => volume * volume * 0.55;
/** Slides there, and arrives: what only comes nearer and nearer to nothing ends as denormal numbers, which are very slow. */
const near = (x: number, to: number, part: number) => (Math.abs(to - x) < 1e-6 ? to : x + (to - x) * part);

/** A smooth bump `len` samples long. */
const hann = (j: number, len: number) => (j >= 0 && j < len ? 0.5 - 0.5 * Math.cos((2 * Math.PI * j) / len) : 0);
/** Phase delay, in samples, of a first-order allpass at angle w. */
const allpassDelay = (c: number, w: number) => -(Math.atan2(-Math.sin(w), c + Math.cos(w)) - Math.atan2(-c * Math.sin(w), 1 + c * Math.cos(w))) / w;
/** The same for the one-pole low-pass that is a string's loss. */
const lossDelay = (p: number, w: number) => Math.atan2(p * Math.sin(w), 1 - p * Math.cos(w)) / w;

/** One second-order filter, as in the audio EQ cookbook. */
class Biquad {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private z1 = 0;
  private z2 = 0;

  private set(b0: number, b1: number, b2: number, a0: number, a1: number, a2: number) {
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
    return this;
  }
  private static at(f: number, q: number, sr: number) {
    const w = (2 * Math.PI * Math.min(f, sr * 0.49)) / sr;
    return { c: Math.cos(w), a: Math.sin(w) / (2 * q), s: Math.sin(w) };
  }
  lowpass(f: number, q: number, sr: number) {
    const { c, a } = Biquad.at(f, q, sr);
    return this.set((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + a, -2 * c, 1 - a);
  }
  highpass(f: number, q: number, sr: number) {
    const { c, a } = Biquad.at(f, q, sr);
    return this.set((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + a, -2 * c, 1 - a);
  }
  /** Passes its own frequency as it is, with no change of phase. */
  bandpass(f: number, q: number, sr: number) {
    const { c, a } = Biquad.at(f, q, sr);
    return this.set(a, 0, -a, 1 + a, -2 * c, 1 - a);
  }
  peak(f: number, q: number, db: number, sr: number) {
    const { c, a } = Biquad.at(f, q, sr);
    const g = 10 ** (db / 40);
    return this.set(1 + a * g, -2 * c, 1 - a * g, 1 + a / g, -2 * c, 1 - a / g);
  }
  shelf(f: number, db: number, high: boolean, sr: number) {
    const { c, s } = Biquad.at(f, 1, sr);
    const g = 10 ** (db / 40);
    const a = s * Math.SQRT1_2 * 2 * Math.sqrt(g);
    const h = high ? -1 : 1;
    return this.set(
      g * (g + 1 - h * (g - 1) * c + a), 2 * h * g * (g - 1 - h * (g + 1) * c), g * (g + 1 - h * (g - 1) * c - a),
      g + 1 + h * (g - 1) * c + a, -2 * h * (g - 1 + h * (g + 1) * c), g + 1 + h * (g - 1) * c - a,
    );
  }
  run(x: number) {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }
  clear() {
    this.z1 = this.z2 = 0;
  }
}

/** What one chunk of sound is gathered in: the two sides going into the amps, then what was plucked and what was sung, in mono. */
class Bus {
  readonly l = new Float64Array(CHUNK);
  readonly r = new Float64Array(CHUNK);
  readonly plucked = new Float64Array(CHUNK);
  readonly sung = new Float64Array(CHUNK);
  /** The amps' sound a moment ago, as it reaches the wires. */
  readonly air = new Float64Array(CHUNK);
  /** How hard plucks are knocking the instrument's body. */
  readonly knock = new Float64Array(CHUNK);
  /** What a hand lies on, and how hard it is knocked: a muted stroke is mostly the body's thump. */
  readonly thudL = new Float64Array(CHUNK);
  readonly thudR = new Float64Array(CHUNK);
  clear() {
    this.knock.fill(0);
    this.thudL.fill(0);
    this.thudR.fill(0);
    this.l.fill(0);
    this.r.fill(0);
    this.plucked.fill(0);
    this.sung.fill(0);
  }
}

/**
 * One steel string, as a wave that runs along it and back: a delay as long as one period, a fraction of a sample more
 * through an allpass, a little stiffness, and the loss of a little of its highs each time round. What is heard is taken
 * near one end, where a pickup would be.
 */
/**
 * A string swings two ways at once: across its body and toward it. Toward it, it pulls the bridge harder, so it is louder at
 * first and dies sooner; and it is tuned a hair apart, so the two shimmer against each other as they ring. This is the second.
 */
class Twin {
  private readonly buf = new Float64Array(SIZE);
  private w = 0;
  private whole = 98;
  private frac = 0;
  private fx = 0;
  private fy = 0;
  private s1x = 0;
  private s1y = 0;
  private s2x = 0;
  private s2y = 0;
  private lp = 0;
  private g = 0.99;
  private p = 0.2;
  private stiff = 0;

  tune(f0: number, t60: number, p: number, stiff: number, sr: number) {
    const w = (2 * Math.PI * f0) / sr;
    const at = (1 - p) / Math.sqrt(1 - 2 * p * Math.cos(w) + p * p);
    this.g = Math.min(0.9999, 10 ** (-3 / (f0 * t60)) / at);
    this.p = p;
    this.stiff = stiff;
    const rest = sr / f0 - 2 * allpassDelay(stiff, w) - lossDelay(p, w);
    this.whole = Math.max(2, Math.floor(rest - 0.5));
    const want = rest - this.whole;
    let d = want;
    for (let k = 0; k < 2; k++) d -= allpassDelay((1 - d) / (1 + d), w) - want;
    this.frac = (1 - d) / (1 + d);
  }

  run(e: number) {
    const read = this.buf[(this.w - this.whole) & MASK];
    const f = this.frac * (read - this.fy) + this.fx;
    this.fx = read;
    this.fy = f;
    const a1 = this.stiff * (f - this.s1y) + this.s1x;
    this.s1x = f;
    this.s1y = a1;
    const a2 = this.stiff * (a1 - this.s2y) + this.s2x;
    this.s2x = a1;
    this.s2y = a2;
    this.lp += (1 - this.p) * (a2 - this.lp);
    const s = this.g * this.lp + e;
    this.buf[this.w] = s;
    this.w = (this.w + 1) & MASK;
    return s;
  }

  clear() {
    this.buf.fill(0);
    this.fx = this.fy = this.s1x = this.s1y = this.s2x = this.s2y = this.lp = 0;
  }
}

class Str implements Sounder {
  active = false;
  id = -1;
  x = 0.5;
  readonly y = 0.5;
  level = 0;
  source = 0;
  pitch = 60;
  /** Its own note: 0 while there is no string. */
  base = 0;
  /** Semitones a hand is pushing it up by. */
  push = 0;
  toPush = 0;
  damped = false;
  /** The harmonic a magnet holds it on, or 0. */
  harmonic = 0;
  magnetId = -1;
  magnetSource = 0;
  pulsed = false;
  /** How much of the time the magnet is let sing now, and samples until the pulse it is in ends. */
  gate = 0;
  gateLeft = 0;
  /** How far it swings, and how much of that is the harmonic a magnet holds. */
  ring = 0;
  sing = 0;
  ending = false;
  stale = true;
  /** What sort of string it is: a place in VOICES. */
  voice: (typeof VOICES)[number] = VOICES[0];

  private readonly buf = new Float64Array(SIZE);
  private w = 0;
  private period = 100;
  private whole = 98;
  private frac = 0;
  private fx = 0;
  private fy = 0;
  private s1x = 0;
  private s1y = 0;
  private s2x = 0;
  private s2y = 0;
  private g = 0.999;
  private p = 0.2;
  private stiff = STIFF;
  private lp = 0;
  private last = 0;
  private pick = 12;
  /** 0 ringing freely to 1 held still. */
  private damp = 0;
  /** How still the way it was last struck holds it: a palm on it, or a hand across it. */
  mute = 0;
  /** Semitones it is still below its note, gliding up from where a slide struck it. */
  private glide = 0;
  private slid = 0;
  private bent = 0;
  private gain = 0;
  private fade = 1;
  /** Swells in when a magnet is put on. */
  private swell = 0;
  private open = 0;
  /** Seconds since it was plucked: feedback holds it for a while, then lets it go. */
  private age = 99;
  private panL = Math.SQRT1_2;
  private panR = Math.SQRT1_2;

  /** The pluck going in: samples since it began, how many it lasts, how far apart its two halves are, and how hard. */
  private exAt = 0;
  private exLen = 0;
  private exGap = 0;
  private exAmp = 0;
  private exFrom = -1;
  /** How much of a pluck is the pick and how much the scrape of dead strings, and how long that scrape lasts. */
  private exPick = 1;
  private exNoise = 0;
  private exNoiseLen = 0;
  /** With no pickup, what goes in is how far the pluck pulls the string, not how fast: summed, and softened by the finger. */
  private exSum = 0;
  private exSoft = 0;
  private exK = 1;
  private exNorm = 1;
  /** Which way the plectrum goes: in and out by turns. */
  private stroke = 1;
  /** How far it swung when last struck, slowly forgotten; and the buzz of it grazing its bridge, sung up high. */
  private swung = 0;
  private readonly buzz = new Biquad();
  private buzzing = 0;
  /** The other way it swings; and how far off its note a pluck has it now, in semitones, settling as it rings. */
  private readonly twin = new Twin();
  private settle = 0;
  private settled = 0;

  private readonly band = new Biquad();
  private readonly first = new Biquad();
  private readonly bloom = new Biquad();
  private bloomed = 0;

  constructor(private readonly sr: number) {}

  place(x: number) {
    this.x = clamp(x);
    const w = (0.18 + 0.64 * this.x) * Math.PI * 0.5;
    this.panL = Math.cos(w);
    this.panR = Math.sin(w);
  }

  pluck(e: Pluck, from: number, noise: Noise) {
    const { sr } = this;
    if (e.pitch) {
      this.base = e.pitch;
      this.stale = true;
    }
    if (!this.base) return;
    const kind = e.kind ?? 0;
    // A magnet that keeps it singing is not stopped by a palm.
    this.mute = this.harmonic && !this.pulsed ? 0 : MUTE[kind] ?? 0;
    if (this.mute > this.damp) {
      this.damp = this.mute;
      this.stale = true;
    }
    this.glide = kind === 3 ? SLIDE : 0;
    // Plucked hard, a string is stretched sharp a moment; a sitar's player leans up into the note.
    if (this.voice.start) {
      this.settle = this.voice.start * clamp(e.force) ** 2 * clamp(1.4 - (this.base - 40) / 30, 0.3, 1.4);
      this.stale = true;
    }
    if (this.stale || this.glide) this.tune(0);
    const force = clamp(e.force);
    const hard = 0.3 + 0.7 * force;
    // Palm-muted, the pick sinks into a string that is held: broader, so darker and thicker, and harder, as it is stopped so soon.
    const thick = kind === 1 ? 2.4 : 1;
    this.exLen = Math.max(4, Math.min(this.period / (kind === 1 ? 1.5 : 3), this.voice.finger * thick * sr * (0.0021 - 0.0017 * hard) * (1 + 0.1 * noise.next())));
    // Plucked near the middle it is round; near the end, thin and bright.
    const near = clamp(Math.min(e.at, 1 - e.at), 0.04, 0.5);
    // Left to ring, an acoustic is only ever plucked over its box, well short of the middle, where it would sound hollow.
    const at = this.voice.knock && !MUTE[kind] && near > 0.2 ? 0.2 + 0.15 * (near - 0.2) : near;
    this.exGap = Math.max(1, Math.round(at * this.period));
    this.exAmp = 0.5 * force ** 1.25 * (kind === 1 ? 1.6 : 1);
    const [soft, hard2] = this.voice.soft;
    if (soft) {
      this.exK = 1 - Math.exp((-2 * Math.PI * (soft + (hard2 - soft) * force ** 1.5)) / sr);
      this.exNorm = 2 / this.exLen;
      this.exSum = 0;
      this.exSoft = 0;
      if (this.voice.jawari) {
        this.stroke = -this.stroke;
        if (this.stroke < 0) this.exAmp *= 0.8;
      } else this.stroke = 1;
    }
    // Dead strings: mostly the scrape of the pick over them, with very little note.
    this.exPick = kind === 2 ? 0.3 : 1;
    this.exNoise = kind === 2 ? 1.1 : 0;
    this.exNoiseLen = kind === 2 ? Math.round(sr * (0.006 + 0.004 * (1 - force))) : 0;
    this.exAt = 0;
    this.exFrom = from;
    this.id = e.id;
    if (!this.harmonic) this.source = e.source ?? 0;
    this.damped = false;
    this.age = 0;
    this.wake();
  }

  /** A pulse begins: the magnet sings, with a little pick to start it. */
  beat(length: number, from: number, id: number, noise: Noise) {
    this.gate = 1;
    this.gateLeft = length * this.sr + from;
    this.pluck({ type: 'pluck', id, string: 0, time: 0, force: 0.42, at: 0.18 }, from, noise);
  }

  wake() {
    if (!this.active) this.gain = 0;
    // Woken while fading out, as when a wire is put back on the string it had, it comes back in smoothly.
    this.fade = 1;
    this.ending = false;
    this.active = true;
  }

  /** Works out its delay and loss for the pitch it is at now. */
  private tune(bend: number) {
    const { sr } = this;
    const pitch = this.base + this.push + this.glide + this.settle + bend;
    const f0 = hz(pitch);
    const w = (2 * Math.PI * f0) / sr;
    // Low strings ring for longer, and lose their highs sooner.
    const v = this.voice;
    const free = v.ring * clamp(7 * 2 ** ((40 - this.base) / 24), 1.6, 9);
    const t60 = Math.exp(Math.log(free) + (Math.log(0.09) - Math.log(free)) * this.damp);
    // Highs lose more each way along it the higher they are, as the square of their frequency: so set, they die well before the note.
    const k = (v.loss * sr * sr) / (2 * Math.PI * Math.PI * f0);
    const lossy = v.loss ? Math.min(0.9, (1 + 2 * k - Math.sqrt(1 + 4 * k)) / (2 * k)) : clamp(v.dark * clamp(0.33 * (100 / f0) ** 0.6, 0.04, 0.5), 0.02, 0.75);
    const p = lossy * (1 - this.damp) + 0.6 * this.damp;
    const at = (1 - p) / Math.sqrt(1 - 2 * p * Math.cos(w) + p * p);
    this.g = Math.min(0.99995, 10 ** (-3 / (f0 * t60)) / at);
    this.p = p;
    this.period = sr / f0;
    this.stiff = STIFF * v.stiff * clamp(this.period / 400);
    const rest = this.period - 2 * allpassDelay(this.stiff, w) - lossDelay(p, w);
    this.whole = Math.max(2, Math.floor(rest - 0.5));
    const want = rest - this.whole;
    // The allpass is only exactly its delay at the lowest notes, so it is set twice, each time by how far off it was.
    let d = want;
    for (let k = 0; k < 2; k++) d -= allpassDelay((1 - d) / (1 + d), w) - want;
    this.frac = (1 - d) / (1 + d);
    this.pick = Math.max(1, Math.round(v.pickup * this.period));
    if (v.twin) this.twin.tune(f0 + v.beat, t60 * v.sooner, p, this.stiff, sr);
    const n = this.harmonic || 1;
    const top = sr * 0.45;
    this.band.bandpass(Math.min(top, f0 * n), 10, sr);
    this.first.bandpass(f0, 6, sr);
    const blooms = this.harmonic > 2 ? this.harmonic : 2 * n;
    this.bloom.bandpass(Math.min(top, f0 * blooms), 14, sr);
    this.pitch = this.base + (this.harmonic ? 12 * Math.log2(this.harmonic) : 0);
    this.stale = false;
  }

  /** Adds one chunk to the bus. `level` is how loud its source is let through, `fed` how much feedback there is now. */
  render(bus: Bus, own: Float64Array, level: number, bend: number, bending: boolean, fed: number, noise: Noise) {
    const { sr, buf } = this;
    const quick = ease(0.012, sr);
    this.push = near(this.push, this.toPush, ease(0.03, sr));
    this.glide = near(this.glide, 0, ease(GLIDE, sr));
    const holding = this.damped || (this.pulsed && this.harmonic > 0 && this.gate === 0);
    const still = Math.max(+holding, this.mute);
    const damp = near(this.damp, still, still > this.damp ? quick : ease(0.04, sr));
    this.settle = near(this.settle, 0, ease(SETTLE, sr));
    if (this.stale || damp !== this.damp || this.push !== this.bent || this.glide !== this.slid || this.settle !== this.settled || bending) {
      this.damp = damp;
      this.bent = this.push;
      this.slid = this.glide;
      this.settled = this.settle;
      this.tune(bend);
    }
    const singing = this.harmonic > 0 && (!this.pulsed || this.gate > 0);
    this.swell = singing ? near(this.swell, 1, this.pulsed ? 1 : ease(1.6, sr)) : 0;
    this.open = near(this.open, singing ? 1 : 0, ease(0.004, sr));
    if (this.pulsed && this.gate) {
      this.gateLeft -= CHUNK;
      if (this.gateLeft <= 0) this.gate = 0;
    }
    this.age += CHUNK / sr;

    // A magnet holds it at a set swing, however long or short it is. The note itself is held down when it sings a harmonic.
    const sung = this.harmonic > 0 && this.open > 1e-4;
    const toward = SING * this.swell ** 2 * this.open * level;
    // In one turn round the string, a push of k each sample adds only k of what there was, so these are large.
    const push = 1.2 / this.period;
    const hold = this.harmonic > 1 ? 0.3 : 0;
    // Feedback lets a ringing string bloom into its octave for a while, more the longer it may.
    const life = this.harmonic ? 1 : Math.exp(-this.age / (0.6 + 5 * fed));
    const blooming = fed > 0.01 && life > 0.02;
    const fedPush = (0.6 * fed) / this.period;
    const follow = ease(0.05, sr) / CHUNK;

    let g = this.gain;
    const to = level * this.fade;
    this.gain = Math.abs(to - g) < 1e-5 ? to : g + (to - g) * quick;
    const dg = (this.gain - g) / CHUNK;
    const { l, r, plucked } = bus;
    const kind = this.harmonic ? bus.sung : plucked;
    const exEnd = Math.max(this.exLen + this.exGap, this.exNoiseLen);
    const { comb, knock } = this.voice;
    const soft = this.voice.soft[0] > 0;
    const jawari = this.voice.jawari;
    let bridge = 0;
    if (jawari) {
      // The louder it grazes the bridge, the higher its buzz sings, falling as the note dies.
      bridge = BRIDGE * this.swung;
      this.buzzing = clamp(this.ring / Math.max(1e-6, this.swung) * 3);
      this.buzz.bandpass(1400 + 3600 * this.buzzing, 0.9, sr);
    }
    const forget = jawari ? Math.exp(-1 / (sr * 8)) : 1;
    const twin = this.voice.twin;
    const thud = knock > 0 && this.mute > 0;
    const exTail = soft ? Math.round(5 / this.exK) : 0;
    let ring = this.ring;
    let sing = this.sing;
    let bloomed = this.bloomed;
    for (let i = 0; i < CHUNK; i++) {
      let e = 0;
      if (this.exFrom >= 0 && i >= this.exFrom) {
        const k = this.exAt++;
        const { exLen, exGap, exAmp } = this;
        // A pick: one push, the same pulled back from where its reflection comes, and a little scrape of noise.
        e = exAmp * (this.exPick * (hann(k, exLen) - hann(k - exGap, exLen) + 0.12 * noise.next() * Math.exp(-k / exLen)) + (this.exNoise ? this.exNoise * noise.next() * hann(k, this.exNoiseLen) : 0));
        if (soft) {
          // Summed, the push and its reflection make the shape the string is pulled to: its partials fall as one over their number.
          this.exSum += e * this.exNorm;
          this.exSoft += this.exK * (this.exSum - this.exSoft);
          e = this.exSoft * this.stroke;
          if (k >= exEnd) this.exSum = 0;
        }
        if (knock) bus.knock[i] += knock * e * g;
        if (thud) {
          bus.thudL[i] += KNOCK * knock * e * g;
          bus.thudR[i] += KNOCK * knock * e * g;
        }
        if (k >= exEnd + exTail) this.exFrom = -1;
      }
      const read = buf[(this.w - this.whole) & MASK];
      const f = this.frac * (read - this.fy) + this.fx;
      this.fx = read;
      this.fy = f;
      const a1 = this.stiff * (f - this.s1y) + this.s1x;
      this.s1x = f;
      this.s1y = a1;
      const a2 = this.stiff * (a1 - this.s2y) + this.s2x;
      this.s2x = a1;
      this.s2y = a2;
      this.lp += (1 - this.p) * (a2 - this.lp);
      let s = this.g * this.lp + e;
      if (sung) {
        const b = this.band.run(this.last + noise.next() * 1e-5);
        sing += (Math.abs(b) - sing) * follow;
        s += push * clamp((toward - sing * 1.57) / (0.25 * SING)) * softclip(b * 2e4);
        if (hold) s -= hold * this.first.run(this.last);
      }
      if (blooming) {
        // Mostly its own sound, so that it knows how far it has bloomed; a little of the amp's, so that wires stir each other.
        const b = this.bloom.run(this.last + 0.02 * bus.air[i]);
        bloomed += (Math.abs(b) - bloomed) * follow;
        s += fedPush * clamp((BLOOM * life - bloomed * 1.57) / (0.3 * BLOOM)) * softclip(b * 2e4);
      }
      buf[this.w] = s;
      this.w = (this.w + 1) & MASK;
      this.last = s;
      ring += (Math.abs(s) - ring) * follow;
      g += dg;
      let heard = s - comb * buf[(this.w - 1 - this.pick) & MASK];
      if (twin) {
        const t = this.twin.run(e * twin);
        heard += t;
        ring += (Math.abs(t) - ring) * follow * 0.25;
      }
      if (jawari) {
        // Swung past the bridge, the string grazes it there: flattened on that side, and buzzing.
        this.swung = Math.max(Math.abs(s), this.swung * forget);
        const over = s > bridge ? s - bridge : 0;
        heard += BUZZ * this.buzz.run(over) - 0.5 * over;
      }
      const out = heard * g;
      l[i] += out * this.panL;
      r[i] += out * this.panR;
      if (thud) {
        bus.thudL[i] += out * this.panL;
        bus.thudR[i] += out * this.panR;
      }
      kind[i] += out;
      own[i] += out;
    }
    if (this.exFrom > 0) this.exFrom = 0;
    this.ring = ring;
    this.sing = sung ? sing : 0;
    this.bloomed = blooming ? bloomed : 0;
    this.level = ring * this.gain;
    if (this.ending) this.fade = Math.max(0, this.fade - CHUNK / (sr * CLOSE));
    const waiting = this.harmonic > 0 && singing;
    if ((!this.fade && this.ending) || (ring < QUIET && this.exFrom < 0 && !waiting)) this.sleep();
  }

  sleep() {
    this.active = false;
    this.level = this.ring = this.sing = 0;
    this.buf.fill(0);
    this.twin.clear();
    this.settle = this.settled = 0;
    this.fx = this.fy = this.s1x = this.s1y = this.s2x = this.s2y = this.lp = this.last = 0;
    this.band.clear();
    this.first.clear();
    this.bloom.clear();
    this.exFrom = -1;
    this.swell = this.open = 0;
    this.mute = this.glide = 0;
  }
}

/**
 * A valve amp, a little pushed, into a speaker cabinet. The middle is lifted and the lows held back before it breaks up,
 * as pedals do, so that chords stay clear and the lows come back in the cabinet. Breaking up is worked out four times as
 * finely as it is heard, and its two stages lean one way, which is what makes it sound warm.
 */
class Amp {
  private readonly tight = new Biquad();
  private readonly hump = new Biquad();
  private readonly pickup = new Biquad();
  private readonly up = [new Biquad(), new Biquad()];
  private readonly down = [new Biquad(), new Biquad(), new Biquad(), new Biquad()];
  private readonly stack = [new Biquad(), new Biquad(), new Biquad(), new Biquad()];
  private readonly cab = [new Biquad(), new Biquad(), new Biquad(), new Biquad(), new Biquad()];
  private pre = 1;
  private pre2 = 1;
  private post = 1;
  private dcIn = 0;
  private dcOut = 0;
  private dc2In = 0;
  private dc2Out = 0;
  /** Between the two stages the highs are softened, as in a real amp, so that the second never turns them to a square. */
  private between = 0;
  private readonly soften: number;
  private readonly dcKeep: number;
  /** How hard it is being pushed, for the picture. */
  env = 0;
  private readonly follow: number;
  private static readonly BIAS = 0.28;
  private static readonly SB = softclip(Amp.BIAS);

  constructor(private readonly sr: number, side: number) {
    const over = sr * OVER;
    // Fourth order on the way up, eighth on the way down: what breaking up adds above 16 kHz is gone before it can fold back.
    const q = [0.541, 1.307];
    this.up.forEach((b, i) => b.lowpass(16000, q[i], over));
    [0.51, 0.6, 0.9, 2.56].forEach((qq, i) => this.down[i].lowpass(16000, qq, over));
    this.tight.highpass(95, 0.6, sr);
    this.hump.peak(720, 0.8, 5, sr);
    // A pickup and its cable: highs roll off past a gentle peak.
    this.pickup.lowpass(4800 + 300 * side, 1.1, sr);
    this.dcKeep = 1 - (2 * Math.PI * 12) / sr;
    this.soften = 1 - Math.exp((-2 * Math.PI * 6500) / over);
    this.follow = 1 - Math.exp(-1 / (sr * 0.08));
    const [peak, top] = side ? [2700, 5800] : [2300, 5200];
    this.cab[0].highpass(72, 0.7, sr);
    this.cab[1].peak(105, 1.2, 3.5, sr);
    this.cab[2].peak(peak, 1.6, 3, sr);
    this.cab[3].lowpass(top, 0.72, sr);
    this.cab[4].lowpass(top * 1.12, 0.6, sr);
  }

  set(drive: number, tone: number) {
    const { sr } = this;
    this.pre = 1.1 * 10 ** ((32 * drive) / 20);
    this.pre2 = 1 + 1.6 * drive;
    // Each drive comes out about as loud as another.
    this.post = 0.3 / Math.abs(this.shape(0.32));
    this.stack[0].shelf(110, 3, false, sr);
    this.stack[1].peak(600, 0.7, -5 + 6 * tone, sr);
    this.stack[2].shelf(2500, -9 + 13 * tone, true, sr);
    this.stack[3].lowpass(3500 * 2 ** (1.6 * tone), 0.7, sr);
  }

  private shape(x: number) {
    const v = softclip(x * this.pre + Amp.BIAS) - Amp.SB;
    return softclip(v * this.pre2);
  }

  run(x: number) {
    const shaped = this.pickup.run(this.hump.run(this.tight.run(x)));
    this.env += (Math.abs(shaped) - this.env) * this.follow;
    let out = 0;
    for (let k = 0; k < OVER; k++) {
      const u = this.up[1].run(this.up[0].run(k ? 0 : shaped * OVER));
      let v = softclip(u * this.pre + Amp.BIAS) - Amp.SB;
      // What leaning one way leaves behind is taken out before the second stage.
      const d = v - this.dc2In + this.dcKeep * this.dc2Out;
      this.dc2In = v;
      this.dc2Out = d;
      this.between += this.soften * (d - this.between);
      v = softclip(this.between * this.pre2);
      out = this.down[3].run(this.down[2].run(this.down[1].run(this.down[0].run(v))));
    }
    let y = out * this.post;
    const d = y - this.dcIn + this.dcKeep * this.dcOut;
    this.dcIn = y;
    this.dcOut = d;
    y = d;
    for (const b of this.stack) y = b.run(y);
    for (const b of this.cab) y = b.run(y);
    return y;
  }

  /** How far into breaking up it is: 0 clean, towards 1 as hot as it gets. */
  get heat() {
    const into = this.env * this.pre * this.pre2;
    return into / (into + 1.2);
  }
}

/**
 * A string nobody plays, ringing along with the notes that share its pitches: a sitar's sympathetic strings. Tuned to within a
 * cent, its own softening counted in its length, so that it never beats against the note that wakes it.
 */
class Taraf {
  private readonly buf = new Float64Array(4096);
  private w = 0;
  private whole = 100;
  private a = 0;
  private x1 = 0;
  private y1 = 0;
  private g = 0.99;
  private lp = 0;
  private static readonly K = 0.6;

  tune(pitch: number, sr: number, t60: number) {
    const f = hz(pitch);
    const w = (2 * Math.PI * f) / sr;
    const K = Taraf.K;
    // The softening's delay and loss at its note, from its response there.
    const re = 1 - (1 - K) * Math.cos(w);
    const im = (1 - K) * Math.sin(w);
    const lag = Math.atan2(im, re) / w;
    const at = K / Math.hypot(re, im);
    const rest = sr / f - lag;
    this.whole = Math.max(2, Math.floor(rest - 0.5));
    const d = rest - this.whole;
    this.a = (1 - d) / (1 + d);
    this.g = Math.min(0.9999, 10 ** (-3 / (f * t60)) / at);
  }

  run(x: number) {
    const read = this.buf[(this.w - this.whole) & 4095];
    const y = this.a * (read - this.y1) + this.x1;
    this.x1 = read;
    this.y1 = y;
    this.lp += Taraf.K * (y - this.lp);
    this.buf[this.w] = x + this.g * this.lp;
    this.w = (this.w + 1) & 4095;
    return y;
  }

  clear() {
    this.buf.fill(0);
    this.lp = this.x1 = this.y1 = 0;
  }
}

/** An acoustic guitar's box: its air, its top, and what rings in them above, each a moment: hertz, how sharp, and how loud in dB, under strings left to ring and under muted ones. */
const MODES: [number, number, number, number][] = [
  [101, 18, -14, 0], [194, 25, -9, -2], [231, 25, -9, -6], [262, 30, -9, -9], [315, 30, -12, -12], [385, 30, -12, -12], [481, 30, -12, -12], [749, 35, -16, -16], [1000, 35, -18, -18], [1400, 35, -18, -18],
];
/** How much of a pluck goes straight into the box. */
const KNOCK = 12;

/**
 * The wooden body of an instrument with no amp. An acoustic's box rings under every note, and knocks with every pluck; it is
 * heard as a good recording hears it, the boom of the box held down under notes that ring, and clear above. A sitar's gourd lets no
 * lows through and sings in a nasal middle; sympathetic strings under the main ones, tuned to the notes of the scale, ring on.
 */
class Body {
  private readonly eq = [new Biquad(), new Biquad(), new Biquad(), new Biquad(), new Biquad()];
  private readonly modes = MODES.map(() => new Biquad());
  private readonly weights = MODES.map(([, , d]) => 10 ** (d / 20));
  /** How much more of each a muted string wakes. */
  private readonly thumps = MODES.map(([, , d, muted]) => 10 ** (muted / 20) - 10 ** (d / 20));
  private readonly tarafs = Array.from({ length: 8 }, () => new Taraf());
  /** A sitar's drone: the root and its fifth, struck again and again while it is played, quietly, under it. */
  private readonly drones = [new Taraf(), new Taraf()];
  private droning = 0;
  private playing = 0;
  private droneAt = 0;
  private droneNext = 0;
  private struck = 0;
  private sym = 0.022;
  private gain = 1;
  private strings = 0;
  private boxed = 0;
  private feed = 0;

  constructor(private readonly sr: number, private readonly side: number) {}

  set(voice: number, tone: number, pitches: number[]) {
    const { sr, side, eq } = this;
    const lift = 3 * (tone - 0.5);
    if (voice === 1) {
      eq[0].highpass(90, 0.7, sr);
      eq[1].peak(240, 1.5, -3, sr);
      eq[2].peak(850, 1.4, -2, sr);
      eq[3].shelf(2200, 5 + lift, true, sr);
      eq[4].lowpass(8000 * 2 ** (0.5 * (tone - 0.5)), 0.6, sr);
      this.gain = 1.25;
    } else {
      eq[0].highpass(160, 0.7, sr);
      eq[1].peak(300, 1.5, 3, sr);
      eq[2].peak(1200, 2, 3, sr);
      eq[3].peak(3500, 1.5, 3 + lift, sr);
      eq[4].lowpass(11500, 0.7, sr);
      this.gain = 2.4;
    }
    MODES.forEach(([f, q], k) => this.modes[k].bandpass(f * (1 + 0.004 * (side ? 1 : -1) * (k % 2 ? 1 : -1)), q, sr));
    this.boxed = voice === 1 ? 1 : 0;
    // A sitar's sympathetic strings: each note of the scale the wires are in, in the octave over middle C, and the lowest's octave.
    const classes = [...new Set(pitches.map((p) => ((p % 12) + 12) % 12))];
    const sa = pitches.length ? ((pitches[0] % 12) + 12) % 12 : 0;
    // An acoustic's own six strings, open, hum along with what is played on the others.
    const open = [40, 45, 50, 55, 59, 64];
    const tuned = (voice === 2 ? [...classes.map((c) => 60 + ((c - sa + 12) % 12) + sa), 72 + sa].sort((a, b) => a - b) : voice === 1 ? open : []).filter((_, k) => k % 2 === side);
    this.sym = voice === 2 ? 0.022 : 0.009;
    this.droning = voice === 2 ? 1 : 0;
    if (voice === 2) {
      // Fifth below and root on one side, root and the root below on the other.
      const [a, b] = side ? [48 + sa, 36 + sa] : [43 + sa, 48 + sa];
      this.drones[0].tune(a, sr, 5);
      this.drones[1].tune(b, sr, 5);
      for (const d of this.drones) d.clear();
      this.droneAt = 0;
      this.droneNext = Math.round(sr * (side ? 0.6 : 0.05));
    }
    this.strings = Math.min(this.tarafs.length, tuned.length);
    for (let i = 0; i < this.strings; i++) {
      this.tarafs[i].tune(tuned[i], sr, (voice === 1 ? 2.5 : 4) * (0.85 + 0.3 * ((i * 0.618) % 1)));
      this.tarafs[i].clear();
    }
  }

  run(x: number, knock: number, thud: number) {
    let y = x;
    if (this.boxed) {
      const into = x + KNOCK * knock;
      for (let k = 0; k < MODES.length; k++) y += 2 * this.modes[k].run(this.weights[k] * into + this.thumps[k] * thud);
    }
    for (const b of this.eq) y = b.run(y);
    if (this.strings) {
      // Woken by the bridge, softened: what they take is quiet, so that they bloom after the note, not over it.
      this.feed += 0.28 * (x - this.feed);
      let ring = 0;
      for (let i = 0; i < this.strings; i++) ring += this.tarafs[i].run(this.feed * this.sym);
      y += ring;
    }
    if (this.droning) {
      // Struck in turn every so often while there is playing, and let go a few seconds after it stops.
      const a = Math.abs(x);
      this.playing += (a > this.playing ? 0.002 : 0.00001) * (a - this.playing);
      let into = 0;
      if (++this.droneAt >= this.droneNext) {
        this.droneAt = 0;
        this.droneNext = Math.round(this.sr * 1.3);
        this.struck = 1 - this.struck;
      }
      if (this.droneAt < 720) into = 0.04 * Math.min(1, this.playing * 40) * hann(this.droneAt, 720);
      y += 0.5 * (this.drones[0].run(this.struck ? 0 : into) + this.drones[1].run(this.struck ? into : 0));
    }
    return y * this.gain;
  }

  clear() {
    for (const b of this.eq) b.clear();
    for (const b of this.modes) b.clear();
    for (const t of this.tarafs) t.clear();
    for (const d of this.drones) d.clear();
    this.feed = this.playing = 0;
  }
}

/** What the engine is doing right now, for display. */
export interface WireInside {
  /** Wires that can be heard. */
  ringing: number;
  /** Magnets singing. */
  singing: number;
  /** 0 clean, up to 1 as hot as the amp gets. */
  heat: number;
  /** Seconds. */
  reverb: number;
}

export class WireEngine implements Instrument<WireEvent> {
  time = 0;
  readonly voices: Str[];
  /** How hot the amp is, then for each string how far it swings, and how much of that a magnet holds. */
  readonly detail = new Float32Array(1 + STRINGS * 2);
  private readonly p: WireParams = { ...WIRE_SOUND };
  private readonly queue = new Array<Pluck | Pulse | undefined>(QUEUE).fill(undefined);
  private waiting = 0;
  private readonly bus = new Bus();
  private readonly owns = Array.from({ length: SOURCES }, () => new Float64Array(CHUNK));
  private readonly heard = new Uint8Array(SOURCES);
  private readonly levels = new Float64Array(SOURCES).fill(1);
  private readonly toLevels = new Float64Array(SOURCES).fill(1);
  private readonly amps: [Amp, Amp];
  private readonly bodies: [Body, Body];
  private instrument = 0;
  private readonly reverb: Reverb;
  private readonly master: Master;
  private readonly noise = new Noise(47);
  /** The amps' sound, kept for the moment it takes to reach the wires again. */
  private readonly air = new Float64Array(1024);
  private airAt = 0;
  private readonly airDelay: number;
  private readonly slow: number;
  private readonly quick: number;
  private readonly cut: number;
  private lowL = 0;
  /** How loud the wooden instruments are now, for the gentle squeeze that holds them together, as a good recording does. */
  private glued = 0;
  private lowR = 0;
  private drive = WIRE_SOUND.drive;
  private tone = WIRE_SOUND.tone;
  private space = WIRE_SOUND.space;
  private volume = WIRE_SOUND.volume;
  private fed = WIRE_SOUND.feedback;
  private bend = 0;
  private heat = 0;
  private room = 1;
  private cutting = false;

  constructor(readonly sampleRate: number, reverb: BufferSource) {
    this.voices = Array.from({ length: STRINGS }, () => new Str(sampleRate));
    this.amps = [new Amp(sampleRate, 0), new Amp(sampleRate, 1)];
    this.bodies = [new Body(sampleRate, 0), new Body(sampleRate, 1)];
    this.reverb = new Reverb(reverb, sampleRate, CHUNK);
    this.master = new Master(sampleRate);
    this.airDelay = Math.round(AIR * sampleRate);
    this.slow = ease(0.05, sampleRate);
    this.quick = ease(0.008, sampleRate);
    this.cut = 1 - Math.exp((-2 * Math.PI * 180) / sampleRate);
    this.voice();
    this.furnish();
  }

  private voice() {
    for (const a of this.amps) a.set(this.drive, this.tone);
    this.shape();
  }
  /** Fits the bodies to the instrument, and to the notes there are for a sitar's sympathetic strings to be tuned to. */
  private shape() {
    if (!this.instrument) return;
    const pitches = [...new Set(this.voices.slice(0, WIRES).filter((v) => v.base).map((v) => v.base))].sort((a, b) => a - b);
    for (const b of this.bodies) b.set(this.instrument, this.tone, pitches);
  }
  private furnish() {
    // In rooms as small as these this reverb rings about 2.2 times as long as it is told to.
    this.reverb.set('t60', decay(this.p.space) / 2.2);
    this.reverb.set('damp', 0.5 - 0.3 * this.p.tone);
  }

  send(e: WireEvent) {
    const s = 'string' in e ? this.voices[e.string] : undefined;
    if ('string' in e && !s) return;
    switch (e.type) {
      case 'tune':
        if (!e.pitch) {
          s!.harmonic = 0;
          s!.ending = s!.active;
          s!.base = 0;
          // The next wire on this string is not pushed by a hand that held this one.
          s!.toPush = 0;
          return;
        }
        if (e.pitch !== s!.base) s!.stale = true;
        s!.base = e.pitch;
        s!.place(e.x);
        if (this.instrument === 2) this.shape();
        return;
      case 'pluck':
      case 'pulse':
        // shortcut: past 256 on their way, further ones are lost. Raise QUEUE if a page ever plans that far ahead.
        if (this.waiting < QUEUE) this.queue[this.waiting++] = e;
        return;
      case 'push':
        s!.toPush = e.semitones;
        return;
      case 'magnet':
        s!.harmonic = Math.max(0, Math.min(8, Math.round(e.harmonic)));
        s!.pulsed = e.pulsed;
        s!.magnetId = e.id;
        s!.magnetSource = e.source;
        s!.stale = true;
        if (!s!.harmonic) {
          s!.gate = 0;
          s!.source = 0;
          this.drop(e.string);
          return;
        }
        s!.source = e.source;
        s!.id = e.id;
        // A key let go of, or a palm, may have left it held still: a magnet frees it.
        s!.damped = false;
        if (!e.pulsed) s!.mute = 0;
        if (!e.pulsed) s!.gate = 1;
        if (s!.base) s!.wake();
        return;
      case 'cancel':
        this.drop(e.string);
        return;
      case 'damp':
        s!.damped = e.on;
        return;
      case 'level':
        this.toLevels[e.source] = e.level;
        return;
      case 'params':
        Object.assign(this.p, e.values);
        if ('space' in e.values || 'tone' in e.values) this.furnish();
        if (e.values.instrument !== undefined && e.values.instrument !== this.instrument) {
          this.instrument = Math.max(0, Math.min(VOICES.length - 1, Math.round(e.values.instrument)));
          for (const v of this.voices) {
            v.voice = VOICES[this.instrument];
            v.stale = true;
          }
          for (const b of this.bodies) b.clear();
          this.shape();
        }
        return;
      case 'panic':
        this.waiting = 0;
        this.queue.fill(undefined);
        for (const v of this.voices) {
          v.harmonic = 0;
          v.gate = 0;
          v.damped = false;
          v.ending = v.active;
        }
        this.cutting = true;
    }
  }

  /** Forgets what a string has been told to play and has not yet. */
  private drop(string: number) {
    for (let i = this.waiting - 1; i >= 0; i--)
      if (this.queue[i]!.string === string) {
        this.queue[i] = this.queue[--this.waiting];
        this.queue[this.waiting] = undefined;
      }
  }

  get inside(): WireInside {
    let [ringing, singing] = [0, 0];
    for (const v of this.voices)
      if (v.active && v.level > 1e-3) {
        if (v.harmonic) singing++;
        else ringing++;
      }
    return { ringing, singing, heat: this.heat, reverb: decay(this.p.space) };
  }

  process(outL: Float32Array, outR: Float32Array, layers?: Float32Array[]) {
    for (let at = 0; at < outL.length; at += CHUNK) this.chunk(outL, outR, at, layers);
    const { detail } = this;
    detail[0] = this.heat;
    this.voices.forEach((v, i) => {
      detail[1 + i * 2] = v.active ? v.level : 0;
      detail[2 + i * 2] = v.active ? v.sing : 0;
    });
  }

  private chunk(outL: Float32Array, outR: Float32Array, at: number, layers?: Float32Array[]) {
    const { p, bus, reverb, master, levels, toLevels, amps, air, sampleRate: sr } = this;
    for (let i = 0; i < this.waiting; ) {
      const e = this.queue[i]!;
      const from = Math.round((e.time - this.time) * sr);
      if (from >= CHUNK) {
        i++;
        continue;
      }
      const s = this.voices[e.string];
      if (e.type === 'pluck') s.pluck(e, Math.max(0, from), this.noise);
      else if (s.harmonic && s.base) s.beat(e.length, Math.max(0, from), s.magnetId, this.noise);
      this.queue[i] = this.queue[--this.waiting];
      this.queue[this.waiting] = undefined;
    }

    this.space += (p.space - this.space) * this.slow;
    this.fed += (p.feedback - this.fed) * this.slow;
    const g0 = loudness(this.volume);
    this.volume += (p.volume - this.volume) * this.slow;
    const g1 = loudness(this.volume);
    if (Math.abs(p.drive - this.drive) > 1e-4 || Math.abs(p.tone - this.tone) > 1e-4) {
      this.drive += (p.drive - this.drive) * this.slow * 4;
      this.tone += (p.tone - this.tone) * this.slow * 4;
      this.voice();
    }
    const bend = this.bend;
    this.bend = Math.abs(p.bend - bend) < 1e-3 ? p.bend : bend + (p.bend - bend) * this.quick;
    for (let k = 0; k < SOURCES; k++) levels[k] = near(levels[k], toLevels[k], this.slow);

    bus.clear();
    for (let i = 0; i < CHUNK; i++) bus.air[i] = air[(this.airAt + i - this.airDelay) & 1023];
    this.heard.fill(0);
    // Feedback needs a loud amp to bloom, and there is none without one.
    const fed = this.instrument ? 0 : this.fed * this.fed * (0.25 + 0.75 * this.heat);
    for (const v of this.voices)
      if (v.active) {
        if (!this.heard[v.source]) this.owns[v.source].fill(0);
        this.heard[v.source] = 1;
        v.render(bus, this.owns[v.source], levels[v.source], this.bend, this.bend !== bend, fed, this.noise);
      }

    const [left, right] = amps;
    const [bodyL, bodyR] = this.bodies;
    const wood = this.instrument > 0;
    const send = 0.25 + 0.85 * this.space;
    const room0 = this.room;
    if (this.cutting) this.room = Math.max(0, room0 - CHUNK / (sr * 0.03));
    for (let i = 0; i < CHUNK; i++) {
      // The speck of noise keeps fading tails out of denormal numbers, which are very slow to compute.
      const floor = this.noise.next() * 1e-9;
      let l = wood ? bodyL.run(bus.l[i] + floor, bus.knock[i], bus.thudL[i]) : left.run(bus.l[i] + floor);
      let r = wood ? bodyR.run(bus.r[i] - floor, bus.knock[i], bus.thudR[i]) : right.run(bus.r[i] - floor);
      if (wood) {
        const a = Math.max(Math.abs(l), Math.abs(r));
        this.glued += (a > this.glued ? GLUE_IN : GLUE_OUT) * (a - this.glued);
        const squeeze = this.glued > GLUE ? (GLUE / this.glued) ** 0.5 : 1;
        l *= squeeze;
        r *= squeeze;
      }
      air[(this.airAt + i) & 1023] = wood ? 0 : (l + r) * 0.5;
      bus.l[i] = l;
      bus.r[i] = r;
      // Lows stay out of the room, so that it stays clear.
      this.lowL += this.cut * (l - this.lowL);
      this.lowR += this.cut * (r - this.lowR);
      reverb.inL[i] = (l - this.lowL) * send + floor;
      reverb.inR[i] = (r - this.lowR) * send - floor;
    }
    this.airAt = (this.airAt + CHUNK) & 1023;
    reverb.process(CHUNK);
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
        layers[0][at + i] = bus.plucked[i] * mono;
        layers[1][at + i] = bus.sung[i] * mono;
        layers[2][at + i] = (bus.l[i] + bus.r[i]) * mono;
        layers[3][at + i] = (wetL + wetR) * mono;
        layers[4][at + i] = 0;
        for (let k = 0; k < SOURCES; k++) layers[LAYERS + k][at + i] = this.heard[k] ? this.owns[k][i] * mono : 0;
      }
    }
    this.heat += ((wood ? 0 : Math.max(left.heat, right.heat)) - this.heat) * this.slow;
    if (!this.room) {
      reverb.clear();
      this.room = 1;
      this.cutting = false;
    }
    this.time += CHUNK / sr;
  }
}
