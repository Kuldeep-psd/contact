import { Master, Noise, softclip } from '../synth/effects';
import { LAYERS, SOURCES, type Instrument, type Sounder } from '../synth/instrument';
import { Reverb } from '../synth/reverb';
import { CHUNK } from '../synth/voice';
import { GEARS_SOUND, KITS, SOUNDS, type GearsEvent, type GearsParams } from './events';
import { EXTRAS, extras, REAL, recorded } from './extras';
import { MAKES } from './kits';

type Hit = Extract<GearsEvent, { type: 'hit' }>;

const [KICK, SNARE, HAT, CLAP, RIM, SHAKER, BASS, KEYS, TICK, BELL, EXTRA] = SOUNDS.map((_, i) => i);
/** Which part of the sound each is shown in: kick, snare and perc, hats, bass and keys. The room is the fifth. */
const LAYER = [0, 1, 2, 1, 1, 2, 3, 3, 1, 1, 1];
/** How far from the middle each may be heard. The low end stays in the middle, as it is mixed. */
const WIDTH = [0, 0.12, 0.55, 0.3, 0.5, 0.7, 0, 0.45, 0.5, 0.4, 0.4];
/** The six square waves of an 808's hats, in Hz. */
const METAL = [205.3, 304.4, 369.6, 522.7, 540, 800];

/** Hits that can ring at once, and voices beyond that for those getting out of the way. */
const RINGING = 32;
const VOICES = 48;
const QUEUE = 512;
const QUIET = 1e-5;
/** Seconds for a voice to close when its place is needed, a hat to be choked, or in a panic. */
const CLOSE = 0.008;

const hz = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12);
const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);
/** How much is left after each sample, to fall by 1/e in this many seconds. */
const keep = (seconds: number, sr: number) => Math.exp(-1 / (sr * seconds));
const ease = (seconds: number, sr: number) => 1 - Math.exp(-CHUNK / (sr * seconds));
const decay = (space: number) => 0.6 * 4 ** space;
const loudness = (volume: number) => volume * volume * 2.25;
const TAU = 2 * Math.PI;
const makeOf = (e: Hit) => MAKES[KITS[e.kit ?? 0] ?? 'classic'];
/** How hard a roll's later strikes are, against its first. */
const ROLL = [0.55, 0.7, 0.85];

/** Smooths the edges of a square wave, which would otherwise fold back down as hiss. */
function blep(t: number, dt: number) {
  if (t < dt) {
    t /= dt;
    return t + t - t * t - 1;
  }
  if (t > 1 - dt) {
    t = (t - 1) / dt;
    return t * t + t + t + 1;
  }
  return 0;
}

/** A state-variable filter: low, band and high pass from one input. */
class Filter {
  low = 0;
  band = 0;
  high = 0;
  private a = 0;
  private b = 0;
  private a1 = 0;
  private a2 = 0;
  private a3 = 0;
  private k = 1;
  set(f: number, q: number, sr: number) {
    const g = Math.tan((Math.PI * Math.min(f, sr * 0.45)) / sr);
    this.k = 1 / q;
    this.a1 = 1 / (1 + g * (g + this.k));
    this.a2 = g * this.a1;
    this.a3 = g * this.a2;
  }
  clear() {
    this.a = this.b = this.low = this.band = this.high = 0;
  }
  run(x: number) {
    const v3 = x - this.b;
    const v1 = this.a1 * this.a + this.a2 * v3;
    const v2 = this.b + this.a2 * this.a + this.a3 * v3;
    this.a = 2 * v1 - this.a;
    this.b = 2 * v2 - this.b;
    this.low = v2;
    this.band = v1;
    this.high = x - this.k * v1 - v2;
  }
}

/** What one chunk of sound is gathered in: the mix, the keys on their own to be dulled, what goes to the room, and each layer. */
class Bus {
  readonly l = new Float64Array(CHUNK);
  readonly r = new Float64Array(CHUNK);
  readonly keysL = new Float64Array(CHUNK);
  readonly keysR = new Float64Array(CHUNK);
  readonly roomL = new Float64Array(CHUNK);
  readonly roomR = new Float64Array(CHUNK);
  readonly layers = Array.from({ length: 4 }, () => new Float64Array(CHUNK));
  readonly one = new Float64Array(CHUNK);
  clear() {
    for (const x of [this.l, this.r, this.keysL, this.keysR, this.roomL, this.roomR, ...this.layers]) x.fill(0);
  }
}

/** One hit: a drum, a note of the 808 or one of a chord, each made the way the machines that made hip hop made them. */
class Voice implements Sounder {
  active = false;
  id = -1;
  x = 0.5;
  readonly y = 0.5;
  level = 0;
  source = 0;
  pitch = 60;
  sound = 0;
  /** Fading out at once: choked, in a panic, or to make way. */
  ending = false;
  /** Samples it has sounded, and the one at which it is let go. */
  private t = 0;
  stop = Infinity;
  private from = 0;
  private fade = 1;
  private gain = 0;
  private vel = 0;
  private panL = 1;
  private panR = 1;
  /** Where it began, before the keys' slow swaying moves it. */
  private pan = 0.5;
  /** Phase in turns, the frequency it is heading for and the one it is at, in Hz. */
  private ph = 0;
  private ph2 = 0;
  private to = 0;
  private f = 0;
  /** How far the pitch has still to fall, and how much of that is left after each sample. */
  private pe = 0;
  private peKeep = 0;
  private env = 0;
  private envKeep = 0;
  private env2 = 0;
  private env2Keep = 0;
  /** A short burst at the start, and how fast it goes. */
  private click = 0;
  private clickKeep = 0;
  /** Rises over the first samples so that nothing begins with a step. */
  private rise = 0;
  private rising = 0;
  private release = 0;
  private drive = 1;
  private tone = 0.5;
  private readonly metal = new Float64Array(6);
  private readonly filter = new Filter();
  private readonly filter2 = new Filter();
  private hp = 0;
  private readonly hpK: number;
  /** The low end of the 808's torn copy, which is taken out of it. */
  private lp = 0;
  private readonly lpK: number;
  make = MAKES.classic;
  /** Samples from one strike of a roll to the next, or 0. */
  private roll = 0;
  /** What a gritty drum last held, and how near it is to looking again. */
  private held = 0;
  private look = 1;
  /** How far it was let through for the kick, at the end of the last chunk. */
  private way = 1;

  /** Which of the pack it plays. */
  bit = 0;

  constructor(private readonly sr: number, private readonly pack: Float32Array[]) {
    this.hpK = 1 - Math.exp((-TAU * 1800) / sr);
    this.lpK = 1 - Math.exp((-TAU * 150) / sr);
  }

  start(e: Hit, from: number, held: boolean, level: number, p: GearsParams, noise: Noise, way: number) {
    const { sr } = this;
    const make = (this.make = makeOf(e));
    this.roll = Math.round((e.roll ?? 0) * sr);
    this.lp = 0;
    this.way = way;
    const sound = clamp(Math.round(e.sound), 0, SOUNDS.length - 1);
    // No two strikes are quite alike.
    const vel = clamp(e.vel * (1 + 0.05 * noise.next()), 0.05, 1);
    const tune = 2 ** (clamp(e.pitch, -24, 24) / 12);
    Object.assign(this, { active: true, ending: false, id: e.id, sound, vel, source: e.source ?? 0, pitch: e.pitch, x: clamp(e.x, 0, 1), from, t: 0, fade: 1, gain: level * vel * this.strength(sound), tone: p.tone });
    this.stop = held ? 0 : clamp(e.length, 0.02, this.longest(sound)) * sr;
    this.held = 0;
    this.look = 1;
    this.ph = this.ph2 = 0;
    this.pe = 1;
    this.rise = 0;
    this.rising = 1 / (sr * 0.0004);
    this.click = 0;
    this.filter.clear();
    this.filter2.clear();
    this.hp = 0;
    this.env2 = this.env2Keep = 0;
    this.pan = 0.5 + (this.x - 0.5) * WIDTH[sound];
    switch (sound) {
      case KICK:
        // A short sine that falls from a knock to a thump, driven a little into saturation.
        this.f = make.kick.f * tune;
        this.peKeep = keep(make.kick.fall, sr);
        this.env = make.kick.short[0];
        this.envKeep = keep(make.kick.short[1], sr);
        this.env2 = make.kick.long[0];
        this.env2Keep = keep(make.kick.long[1], sr);
        this.click = make.kick.click;
        this.clickKeep = keep(make.kick.tick, sr);
        this.drive = (1.3 + 1.4 * vel) * make.kick.drive;
        break;
      case BASS:
        this.f = this.to = hz(e.pitch + p.bend);
        this.strike(vel, p);
        break;
      case SNARE:
        // Two modes of the head, and the wires under it.
        this.f = make.snare.f[0] * tune;
        this.to = make.snare.f[1] * tune;
        this.peKeep = keep(0.008, sr);
        this.env = 1;
        this.envKeep = keep(make.snare.head, sr);
        this.env2 = 1;
        this.env2Keep = keep(make.snare.wires * (0.05 + 0.13 * vel), sr);
        this.click = 1;
        this.clickKeep = keep(0.0018, sr);
        this.filter.set(make.snare.at * (0.75 + 0.6 * p.tone), 0.55, sr);
        this.drive = 1.2 + 0.8 * vel;
        break;
      case HAT: {
        for (let k = 0; k < 6; k++) this.metal[k] = noise.next() * 0.5 + 0.5;
        this.f = tune * make.hat.tune;
        // It stays open until the next one closes it, so the gap is how long it rings.
        const open = clamp((e.length - 0.35) / 1.2, 0, 1) ** 0.8;
        this.env = 1;
        this.envKeep = keep(make.hat.shut + 0.3 * open, sr);
        this.filter.set(make.hat.at * (0.85 + 0.3 * p.tone) * tune ** 0.5, 0.9, sr);
        this.filter2.set(make.hat.low, 0.7, sr);
        this.rising = 1 / (sr * 0.0002);
        break;
      }
      case CLAP:
        // Several hands a few milliseconds apart, then the room they clapped in.
        this.filter.set(1150 * tune, 1.3, sr);
        this.filter2.set(2400 * tune, 1.5, sr);
        this.env = 1;
        this.envKeep = keep(0.0026, sr);
        this.env2Keep = keep(0.12, sr);
        break;
      case RIM:
        this.f = 1680 * tune;
        this.to = 490 * tune;
        this.env = 1;
        this.envKeep = keep(0.009, sr);
        this.env2 = 1;
        this.env2Keep = keep(0.017, sr);
        this.click = 1;
        this.clickKeep = keep(0.0012, sr);
        this.drive = 2;
        this.rising = 1 / (sr * 0.0006);
        break;
      case SHAKER:
        this.filter.set(6400 * tune, 1.3, sr);
        this.env = 1;
        this.envKeep = keep(0.042, sr);
        this.rising = 1 / (sr * 0.007);
        break;
      case KEYS:
        // An electric piano: one sine bending another, brighter the harder it is struck, with a little of the tine's ping.
        this.f = this.to = hz(e.pitch + p.bend + 0.03 * noise.next());
        this.env = 1;
        this.envKeep = keep(make.keys.ring * 2 ** ((60 - e.pitch) / 24), sr);
        this.env2 = 1;
        this.env2Keep = keep(make.keys.bright, sr);
        this.click = make.keys.ping;
        this.clickKeep = keep(0.016, sr);
        this.rising = 1 / (sr * make.keys.rise);
        this.release = keep(make.keys.fade, sr);
        if (make.keys.saw) {
          for (let k = 0; k < 3; k++) this.metal[k] = noise.next() * 0.5 + 0.5;
          this.filter.set(500 + 1200 * p.tone, 0.7, sr);
        }
        break;
      case EXTRA:
        this.bit = clamp(Math.round(e.bit ?? 0), 0, this.pack.length - 1);
        this.f = tune * 2 ** (p.bend / 12);
        break;
      case BELL:
        this.f = hz(e.pitch + p.bend);
        for (let k = 0; k < 2; k++) this.metal[k] = noise.next() * 0.5 + 0.5;
        this.filter.set(2640, 1.1, sr);
        this.env = 0.6;
        this.envKeep = keep(0.012, sr);
        this.env2 = 0.4;
        this.env2Keep = keep(0.09, sr);
        break;
      case TICK:
        this.f = 2500 * tune;
        this.rising = 1 / (sr * 0.001);
        this.env = 1;
        this.envKeep = keep(0.006, sr);
        break;
    }
    this.place(0);
    this.level = vel * level;
  }

  /** An 808 note, new or played again on one that still sounds, which then slides to it. */
  strike(vel: number, p: GearsParams) {
    const { sr } = this;
    this.vel = vel;
    this.pe = 1;
    this.peKeep = keep(0.022, sr);
    this.env = this.t ? this.env : 0;
    this.envKeep = keep(this.make.bass.ring, sr);
    this.rise = this.t ? this.env : 0;
    this.rising = 1 / (sr * (this.t ? 0.004 : 0.0015));
    this.clickKeep = keep(0.0015, sr);
    this.click = 1;
    this.release = keep(0.035, sr);
    this.drive = 1.5 + 1.3 * p.tone;
  }

  /** The same 808 plays its next note: it slides there from wherever it is, without starting again from nothing. */
  again(e: Hit, held: boolean, p: GearsParams) {
    this.strike(clamp(e.vel, 0.05, 1), p);
    Object.assign(this, { id: e.id, pitch: e.pitch, to: hz(e.pitch + p.bend), ending: false, fade: 1 });
    this.stop = held ? 0 : this.t + clamp(e.length, 0.02, this.longest(BASS)) * this.sr;
  }

  /** Whether a roll still has strikes to come. */
  get rolling() {
    return this.t < ROLL.length * this.roll;
  }

  private longest(sound: number) {
    return (sound === BASS ? this.make.bass.most : sound === KEYS ? this.make.keys.most : undefined) ?? Infinity;
  }

  private strength(sound: number) {
    return GAIN[sound] * 10 ** (this.make.gain[sound] / 20);
  }

  private place(sway: number) {
    const w = clamp(this.pan + sway, 0, 1) * Math.PI * 0.5;
    this.panL = Math.cos(w) * Math.SQRT2;
    this.panR = Math.sin(w) * Math.SQRT2;
  }

  /** Lets go: the 808 and the keys fade as a key coming up, a hat closes. */
  damp() {
    if (this.sound === HAT) this.ending = true;
    else this.stop = Math.min(this.stop, this.t);
  }

  /** Sets a new pitch on what is tuned, as the wheel moves. */
  bend(bend: number) {
    if (this.sound === BASS || this.sound === KEYS) this.to = hz(this.pitch + bend);
  }

  /** Adds one chunk to the bus. `level` is how loud its source is let through, `sway` the keys' slow movement, `way` how far the kick lets an 808 through. */
  render(bus: Bus, own: Float64Array, ownKeys: Float64Array, level: number, noise: Noise, sway: number, way: number) {
    const { sr, from, make } = this;
    const out = bus.one;
    out.fill(0);
    const glide = 1 - Math.exp(-1 / (sr * (this.sound === BASS ? make.bass.slide : 0.05)));
    let loud = 0;
    for (let i = from; i < CHUNK; i++, this.t++) {
      this.rise = Math.min(1, this.rise + this.rising);
      let s = 0;
      switch (this.sound) {
        case KICK: {
          const f = this.f * (1 + make.kick.drop * this.pe);
          this.pe *= this.peKeep;
          this.ph += f / sr;
          const body = Math.sin(TAU * this.ph) * (this.env + this.env2);
          this.env *= this.envKeep;
          this.env2 *= this.env2Keep;
          this.hp += this.hpK * (noise.next() - this.hp);
          s = softclip(body * this.drive) * 0.95 + (noise.next() - this.hp) * this.click * (0.2 + 0.25 * this.tone);
          this.click *= this.clickKeep;
          loud = this.env + this.env2;
          break;
        }
        case BASS: {
          this.f += (this.to - this.f) * glide;
          const f = this.f * (1 + make.bass.drop * this.pe);
          this.pe *= this.peKeep;
          this.ph += f / sr;
          if (this.t >= this.stop) this.env *= this.release;
          else if (this.rise < 1) this.env = this.rise;
          else this.env *= this.envKeep;
          const low = Math.sin(TAU * this.ph) * this.env;
          s = softclip(low * this.drive) / softclip(this.drive);
          if (make.bass.over) s += (make.bass.over[0] * Math.sin(TAU * 2 * this.ph) + make.bass.over[1] * Math.sin(TAU * 3 * this.ph)) * this.env * this.env;
          if (make.bass.dirt) {
            const torn = softclip(low * 10);
            this.lp += this.lpK * (torn - this.lp);
            s += make.bass.dirt * (torn - this.lp);
          }
          this.hp += this.hpK * (noise.next() - this.hp);
          s += (noise.next() - this.hp) * this.click * 0.08 * Math.min(1, this.t * this.rising * 4);
          this.click *= this.clickKeep;
          loud = this.env;
          break;
        }
        case SNARE: {
          const bend = 1 + 0.1 * this.pe;
          this.pe *= this.peKeep;
          this.ph += (this.f * bend) / sr;
          this.ph2 += (this.to * bend) / sr;
          const head = (0.58 * Math.sin(TAU * this.ph) + 0.3 * Math.sin(TAU * this.ph2) * this.env) * this.env;
          this.env *= this.envKeep;
          const n = noise.next();
          this.filter.run(n);
          this.hp += this.hpK * (n - this.hp);
          const wires = (this.filter.band * 0.9 + (n - this.hp) * 0.25) * this.env2 * make.snare.hiss;
          this.env2 *= this.env2Keep;
          s = softclip((head + wires * (0.35 + 0.5 * this.vel)) * this.drive) * 0.8 + (n - this.hp) * this.click * 0.4;
          this.click *= this.clickKeep;
          loud = Math.max(this.env, this.env2);
          break;
        }
        case HAT: {
          let sq = 0;
          for (let k = 0; k < 6; k++) {
            const dt = (METAL[k] * this.f) / sr;
            let p = this.metal[k] + dt;
            if (p >= 1) p -= 1;
            this.metal[k] = p;
            sq += (p < 0.5 ? 1 : -1) + blep(p, dt) - blep(p < 0.5 ? p + 0.5 : p - 0.5, dt);
          }
          if (this.roll && this.t && this.t % this.roll === 0) this.env = ROLL[this.t / this.roll - 1] ?? this.env;
          this.filter.run(sq / 6 + make.hat.noise * noise.next());
          this.filter2.run(this.filter.band);
          s = this.filter2.high * this.env * 1.6;
          this.env *= this.envKeep;
          loud = this.env;
          break;
        }
        case CLAP: {
          const n = noise.next();
          // The claps, then the tail once the last one has gone.
          if (this.t === Math.round(0.009 * sr) || this.t === Math.round(0.019 * sr)) this.env = 1;
          if (this.t === Math.round(0.027 * sr)) this.env = this.env2 = 1;
          this.filter.run(n);
          this.filter2.run(n);
          s = (this.filter.band + 0.5 * this.filter2.band) * (this.env + 0.7 * this.env2) * 1.4;
          this.env *= this.envKeep;
          this.env2 *= this.env2Keep;
          loud = this.t < 0.03 * sr ? 1 : this.env2;
          break;
        }
        case RIM: {
          this.ph += this.f / sr;
          this.ph2 += this.to / sr;
          const n = noise.next();
          this.hp += this.hpK * (n - this.hp);
          s = softclip((Math.sin(TAU * this.ph) * this.env + 0.7 * Math.sin(TAU * this.ph2) * this.env2 + (n - this.hp) * this.click) * this.drive) * 0.6;
          this.env *= this.envKeep;
          this.env2 *= this.env2Keep;
          this.click *= this.clickKeep;
          loud = this.env2;
          break;
        }
        case SHAKER: {
          this.filter.run(noise.next());
          s = this.filter.band * this.env * 1.3;
          if (this.rise >= 1) this.env *= this.envKeep;
          loud = this.env;
          break;
        }
        case KEYS: {
          this.f += (this.to - this.f) * glide;
          if (make.keys.saw) {
            let saws = 0;
            for (let k = 0; k < 3; k++) {
              const dt = (this.f * (1 + (k - 1) * 0.0035)) / sr;
              const p = (this.metal[k] + dt) % 1;
              this.metal[k] = p;
              saws += 2 * p - 1 - blep(p, dt);
            }
            this.filter.run(saws / 3);
            this.env *= this.t >= this.stop ? this.release : this.envKeep;
            s = this.filter.low * this.env * 1.7;
            loud = this.env;
            break;
          }
          this.ph += this.f / sr;
          this.ph2 += (this.f * make.keys.ratio) / sr;
          const index = 0.15 + (0.5 + 1.5 * this.vel) * (0.55 + 0.9 * this.tone) * this.env2 * make.keys.index * clamp((sr * 0.45 - this.f) / (3 * this.f * make.keys.ratio), 0, 1);
          s = Math.sin(TAU * this.ph + index * Math.sin(TAU * this.ph2));
          // The ping is fourteen times the note, and kept out of reach of folding back.
          if (this.f * 14 < sr * 0.42) s += Math.sin(TAU * this.ph * 14) * this.click * 0.2;
          this.click *= this.clickKeep;
          this.env2 *= this.env2Keep;
          if (this.t >= this.stop) this.env *= this.release;
          else this.env *= this.envKeep;
          s *= this.env;
          loud = this.env;
          break;
        }
        case EXTRA: {
          const bit = this.pack[this.bit];
          const at = Math.floor(this.ph);
          const [a, b] = [bit[at] ?? 0, bit[at + 1] ?? 0];
          s = a + (b - a) * (this.ph - at);
          this.ph += this.f;
          loud = +(at < bit.length);
          break;
        }
        case BELL: {
          let sq = 0;
          for (let k = 0; k < 2; k++) {
            const dt = (this.f * (k ? 1.48 : 1)) / sr;
            const p = (this.metal[k] + dt) % 1;
            this.metal[k] = p;
            sq += (p < 0.5 ? 1 : -1) + blep(p, dt) - blep(p < 0.5 ? p + 0.5 : p - 0.5, dt);
          }
          this.filter.run(sq * 0.5);
          loud = this.env + this.env2;
          s = (this.filter.band + 0.25 * this.filter.low) * loud * 1.5;
          this.env *= this.envKeep;
          this.env2 *= this.env2Keep;
          break;
        }
        case TICK: {
          this.ph += this.f / sr;
          s = Math.sin(TAU * this.ph) * this.env;
          this.env *= this.envKeep;
          loud = this.env;
          break;
        }
      }
      if (make.grit && this.sound !== BASS && this.sound !== KEYS && this.sound !== TICK) {
        this.look += make.grit[0] / sr;
        if (this.look >= 1) {
          this.look -= 1;
          this.held = Math.round(s * make.grit[1]) / make.grit[1];
        }
        s = this.held;
      }
      // An 808 rises inside its own envelope, from wherever the last note left it.
      out[i] = this.sound === BASS ? s : s * this.rise;
    }
    this.from = 0;
    // Wrapped, so that a phase never grows past what a float holds exactly.
    if (this.sound !== EXTRA) this.ph %= 1;
    this.ph2 %= 1;

    if (this.ending) this.fade = Math.max(0, this.fade - CHUNK / (sr * CLOSE));
    if (this.sound === KEYS) this.place(sway);
    let g = this.gain;
    this.gain = level * this.fade ** 2 * (3 - 2 * this.fade) * this.vel * this.strength(this.sound);
    const dg = (this.gain - g) / CHUNK;
    const { panL, panR } = this;
    const keys = this.sound === KEYS;
    const [l, r] = keys ? [bus.keysL, bus.keysR] : [bus.l, bus.r];
    const send = make.send[this.sound];
    const way0 = this.way;
    this.way = this.sound === BASS ? way : 1;
    const layer = bus.layers[LAYER[this.sound]];
    for (let i = 0; i < CHUNK; i++) {
      g += dg;
      const v = out[i] * g * (way0 + ((this.way - way0) * (i + 1)) / CHUNK);
      const left = v * panL;
      const right = v * panR;
      l[i] += left;
      r[i] += right;
      bus.roomL[i] += left * send;
      bus.roomR[i] += right * send;
      // Keys are dulled after this, so their layer is added there.
      if (keys) ownKeys[i] += left + right;
      else {
        layer[i] += left + right;
        own[i] += left + right;
      }
    }
    this.level = loud * this.gain;
    if (!this.fade || (this.t > 0.02 * sr + 3 * this.roll && loud < QUIET && this.click < QUIET)) {
      this.active = false;
      this.level = 0;
      this.t = 0;
    }
  }
}
/** How loud each is, against the others. */
const GAIN = [0.32, 0.32, 0.22, 0.16, 0.18, 0.09, 0.2, 0.033, 0.009, 0.2, 0.17];

/** What the engine is doing right now, for display. */
export interface GearsInside {
  /** Voices that can be heard in each layer. */
  kick: number;
  snare: number;
  hats: number;
  tonal: number;
  /** Seconds. */
  reverb: number;
}

export class GearsEngine implements Instrument<GearsEvent> {
  time = 0;
  readonly voices: Voice[];
  private readonly p: GearsParams = { ...GEARS_SOUND };
  /** Hits on their way, in no order, and whether each has already been let go of. */
  private readonly queue = new Array<Hit | undefined>(QUEUE).fill(undefined);
  private readonly letGo = new Uint8Array(QUEUE);
  private waiting = 0;
  private readonly bus = new Bus();
  private readonly owns = Array.from({ length: SOURCES }, () => new Float64Array(CHUNK));
  /** Each source's keys, on their own until they are dulled. */
  private readonly ownKeys = Array.from({ length: SOURCES }, () => new Float64Array(CHUNK));
  private readonly heard = new Uint8Array(SOURCES);
  private readonly levels = new Float64Array(SOURCES).fill(1);
  private readonly toLevels = new Float64Array(SOURCES).fill(1);
  private readonly reverb: Reverb;
  private readonly master: Master;
  private readonly noise = new Noise(47);
  private readonly slow: number;
  private readonly quick: number;
  private readonly cut: number;
  private readonly up: number;
  /** How far a kick has just told the 808s to step back, and how far they have. */
  private kicked = 0;
  private ducked = 0;
  private lowL = 0;
  private lowR = 0;
  /** The keys go through a gentle low pass, twice, the way a worn tape or sampler hears them. */
  private readonly dull = new Float64Array(4);
  private dulling = 0;
  /** Its own copy of that for each source's keys, so their track shows what is heard. */
  private readonly dullOwn = new Float64Array(SOURCES * 2);
  private space = GEARS_SOUND.space;
  private volume = GEARS_SOUND.volume;
  private bend = 0;
  /** The keys' slow sway from side to side, as turns. */
  private sway = 0;
  /** 1 down to 0 while a panic fades the room out, then it is emptied. */
  private room = 1;
  private cutting = false;

  private readonly pack: Float32Array[];

  constructor(readonly sampleRate: number, reverb: BufferSource) {
    const pack = (this.pack = extras(sampleRate));
    this.voices = Array.from({ length: VOICES }, () => new Voice(sampleRate, pack));
    this.reverb = new Reverb(reverb, sampleRate, CHUNK);
    this.master = new Master(sampleRate);
    this.slow = ease(0.05, sampleRate);
    this.quick = ease(0.008, sampleRate);
    this.up = 1 - ease(0.09, sampleRate);
    this.cut = 1 - Math.exp((-TAU * 220) / sampleRate);
    this.furnish();
  }

  private furnish() {
    // In rooms as small as these this reverb rings about 2.2 times as long as it is told to.
    this.reverb.set('t60', decay(this.p.space) / 2.2);
    this.reverb.set('damp', 0.65 - 0.25 * this.p.tone);
    this.dulling = 1 - Math.exp((-TAU * (2000 + 6000 * this.p.tone ** 1.5)) / this.sampleRate);
  }

  send(e: GearsEvent) {
    switch (e.type) {
      case 'hit':
        // shortcut: past 512 on their way, further hits are lost. Raise QUEUE if a page ever plans that far ahead.
        if (this.waiting === QUEUE) return;
        this.letGo[this.waiting] = 0;
        this.queue[this.waiting++] = e;
        return;
      case 'cancel':
        for (let i = this.waiting - 1; i >= 0; i--) if ((this.queue[i]!.source ?? 0) === e.source && !(this.queue[i]!.time <= (e.after ?? -Infinity))) this.drop(i);
        return;
      case 'level':
        this.toLevels[e.source] = e.level;
        return;
      case 'damp':
        for (let i = 0; i < this.waiting; i++) if (this.queue[i]!.id === e.id) this.letGo[i] = 1;
        for (const v of this.voices) if (v.active && v.id === e.id) v.damp();
        return;
      case 'params':
        Object.assign(this.p, e.values);
        if ('space' in e.values || 'tone' in e.values) this.furnish();
        return;
      case 'pack':
        EXTRAS.forEach((name, i) => REAL[name] && (this.pack[i] = recorded(e.data, name, this.sampleRate)));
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
    const e = this.queue[i]!;
    const source = e.source ?? 0;
    const sound = Math.round(e.sound);
    const held = !!this.letGo[i];
    const level = this.levels[source];
    const make = makeOf(e);
    // An 808 is one string: the next note on it slides from the last, unless it is another kit's, which takes its place.
    if (sound === BASS) {
      const on = this.voices.find((v) => v.active && !v.ending && v.sound === BASS && v.source === source);
      if (on?.make === make) {
        on.again(e, held, this.p);
        return true;
      }
      if (on) on.ending = true;
    }
    let free: Voice | undefined, quietest: Voice | undefined;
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
    // One hat closes the last, though only another roll cuts a roll short.
    if (sound === HAT) for (const v of this.voices) if (v.active && v.sound === HAT && v.source === source && (e.roll || !v.rolling)) v.ending = true;
    // As on a sampler's pad, one of the pack played again starts over.
    if (sound === EXTRA) for (const v of this.voices) if (v.active && v.sound === EXTRA && v.source === source && v.bit === (e.bit ?? 0)) v.ending = true;
    if (sound === KICK) this.kicked = Math.max(this.kicked, make.duck * level);
    free.start(e, from, held, level, this.p, this.noise, sound === BASS ? 1 - this.ducked : 1);
    return true;
  }

  get inside(): GearsInside {
    const count = [0, 0, 0, 0];
    for (const v of this.voices) if (v.active && v.level > 1e-4) count[LAYER[v.sound]]++;
    const [kick, snare, hats, tonal] = count;
    return { kick, snare, hats, tonal, reverb: decay(this.p.space) };
  }

  process(outL: Float32Array, outR: Float32Array, layers?: Float32Array[]) {
    for (let at = 0; at < outL.length; at += CHUNK) this.chunk(outL, outR, at, layers);
  }

  private chunk(outL: Float32Array, outR: Float32Array, at: number, layers?: Float32Array[]) {
    const { p, bus, reverb, master, levels, toLevels, sampleRate: sr, dull, dulling } = this;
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
    // A suitcase piano's tremolo, slow and shallow.
    this.sway = (this.sway + (4.2 * CHUNK) / sr) % 1;
    const sway = 0.18 * Math.sin(TAU * this.sway);

    this.ducked += (this.kicked - this.ducked) * this.quick;
    this.kicked = this.kicked < 1e-4 ? 0 : this.kicked * this.up;
    bus.clear();
    this.heard.fill(0);
    for (const v of this.voices)
      if (v.active) {
        if (!this.heard[v.source]) {
          this.owns[v.source].fill(0);
          this.ownKeys[v.source].fill(0);
        }
        this.heard[v.source] = 1;
        if (this.bend !== bend) v.bend(this.bend);
        v.render(bus, this.owns[v.source], this.ownKeys[v.source], levels[v.source], this.noise, sway, 1 - this.ducked);
      }
    for (let i = 0; i < CHUNK; i++) {
      dull[0] += dulling * (bus.keysL[i] - dull[0]);
      dull[1] += dulling * (dull[0] - dull[1]);
      dull[2] += dulling * (bus.keysR[i] - dull[2]);
      dull[3] += dulling * (dull[2] - dull[3]);
      bus.l[i] += dull[1];
      bus.r[i] += dull[3];
      bus.layers[3][i] += dull[1] + dull[3];
    }
    for (let k = 0; k < SOURCES; k++) {
      if (!this.heard[k]) continue;
      const own = this.owns[k];
      const keys = this.ownKeys[k];
      for (let i = 0; i < CHUNK; i++) {
        this.dullOwn[k * 2] += dulling * (keys[i] - this.dullOwn[k * 2]);
        this.dullOwn[k * 2 + 1] += dulling * (this.dullOwn[k * 2] - this.dullOwn[k * 2 + 1]);
        own[i] += this.dullOwn[k * 2 + 1];
      }
    }

    const send = 0.35 + 1.3 * this.space;
    for (let i = 0; i < CHUNK; i++) {
      // The speck of noise keeps fading tails out of denormal numbers, which are very slow to compute.
      const floor = this.noise.next() * 1e-9;
      // Lows stay out of the room, so that the kick and the 808 stay tight.
      this.lowL += this.cut * (bus.roomL[i] + floor - this.lowL);
      this.lowR += this.cut * (bus.roomR[i] - floor - this.lowR);
      reverb.inL[i] = (bus.roomL[i] - this.lowL) * send + floor;
      reverb.inR[i] = (bus.roomR[i] - this.lowR) * send - floor;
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
        for (let k = 0; k < 4; k++) layers[k][at + i] = bus.layers[k][i] * mono;
        layers[4][at + i] = (wetL + wetR) * mono;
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
