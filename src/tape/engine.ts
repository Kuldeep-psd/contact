import { Master, Noise, Saturator } from '../synth/effects';
import { LAYERS, SOURCES, type Instrument, type Sounder } from '../synth/instrument';
import { Reverb } from '../synth/reverb';
import { CHUNK } from '../synth/voice';
import { TAPE_SOUND, type TapeEvent, type TapeParams } from './events';
import { sine, Tine } from './tine';

/** Keys of the electric piano that can sound at once. */
const KEYS = 10;
const REELS = SOURCES - 2;
/** Seconds that one sound fades into another over, where a tape changes or jumps. */
const FADE = 0.008;
/** Seconds a stopped tape takes to come back up to speed. */
const SPIN = 0.2;
/** Seconds a hand that drags a tape takes to change its speed. */
const DRAG = 0.04;
/** How loud each tape is, so that a whole beat on them is as loud as the other programs. */
const LOUD = 0.75;
/** Where each tape sits between the speakers, by its place. */
const PAN = [-0.12, 0.22, -0.3, 0.08, 0.34, -0.4, 0.16, -0.04];
/**
 * Wow, the slow sway of a tape's speed, and flutter, the quick one: each a pair of sways, as seconds it is early or late,
 * and how often. At full Wow the pitch sways by about 0.9%.
 */
const WOW = [[0.0022, 0.53], [0.0012, 0.29]];
const FLUTTER = [[0.000032, 6.7], [0.000014, 11.3]];

const hz = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12);
const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);
const ease = (seconds: number, sr: number) => 1 - Math.exp(-CHUNK / (sr * seconds));
const decay = (space: number) => 0.8 * 4.5 ** space;
const loudness = (volume: number) => volume * volume * 2.25;

/** What a tape holds, and where it is: its beat 0 passed the head on beat `start`, and it has since fallen `lag` beats behind. */
interface View {
  data: Float32Array | null;
  beats: number;
  start: number;
  lag: number;
}
const BLANK: View = { data: null, beats: 1, start: 0, lag: 0 };

/** A key of the electric piano, as the page is told about it. */
class Key extends Tine implements Sounder {
  x = 0.5;
  readonly y = 0.5;
  readonly source = 0;
}

/** One loop of tape going round past its head. */
class Reel {
  cur: View = BLANK;
  /** What it played before, fading out. */
  old: View = BLANK;
  fade = 0;
  next?: { view: View; at: number };
  speed = 1;
  /** The speed a hand holds it to, or null. */
  hand: number | null = null;
  /** How it gets back to where it would have been once let go. */
  back: 'free' | 'spin' | 'glide' = 'free';
  level = 1;
  toLevel = 1;
  /** How loud it has been lately, for the picture. */
  heard = 0;
  readonly turn: number[];
  readonly pl: number;
  readonly pr: number;
  constructor(readonly slot: number, noise: Noise) {
    this.turn = [0, 1, 2, 3].map(() => noise.next());
    const w = (PAN[slot] + 1) * (Math.PI / 4);
    [this.pl, this.pr] = [Math.cos(w), Math.sin(w)];
  }
  get on() {
    return !!(this.cur.data || (this.old.data && this.fade > 0) || this.next);
  }
  /** Seconds it is early or late by at a moment, from wow and flutter. */
  sway(time: number, wow: number, flutter: number) {
    const [[a, fa], [b, fb]] = WOW;
    const [[c, fc], [d, fd]] = FLUTTER;
    const { turn } = this;
    return wow * (a * sine(fa * time + turn[0]) + b * sine(fb * time + turn[1])) + flutter * (c * sine(fc * time + turn[2]) + d * sine(fd * time + turn[3]));
  }
}

/** What the engine is doing right now, for display. */
export interface TapeInside {
  /** Tapes going round, and how many of those a hand is holding back. */
  running: number;
  held: number;
  /** Keys that can be heard. */
  keys: number;
  /** How loud the hiss is, in dB, or -Infinity. */
  hiss: number;
  reverb: number;
}

/** Loops of tape played back past heads, a few electric piano keys over them, and all of it through a worn tape machine. */
export class TapeEngine implements Instrument<TapeEvent> {
  time = 0;
  readonly voices: Key[];
  readonly detail = new Float32Array(REELS * 3);
  private readonly p: TapeParams = { ...TAPE_SOUND };
  private readonly reels: Reel[];
  private readonly noise = new Noise(17);
  private readonly reverb: Reverb;
  private readonly master: Master;
  private readonly sat = [new Saturator(), new Saturator()];
  private readonly owns = Array.from({ length: SOURCES }, () => new Float64Array(CHUNK));
  private readonly levels = new Float64Array(SOURCES).fill(1);
  private readonly toLevels = new Float64Array(SOURCES).fill(1);
  private readonly busL = new Float64Array(CHUNK);
  private readonly busR = new Float64Array(CHUNK);
  private readonly tapes = new Float64Array(CHUNK);
  private readonly keys = new Float64Array(CHUNK);
  private readonly slow: number;
  private readonly drag: number;
  private readonly cut: number;
  private readonly airy: number;
  /** The beat at a moment, and how fast it goes from there. */
  private beat = 0;
  private when = 0;
  private bpm = 72;
  private age = TAPE_SOUND.age;
  private wow = TAPE_SOUND.wow;
  private space = TAPE_SOUND.space;
  private volume = TAPE_SOUND.volume;
  private bend = 0;
  /** The low-pass that age brings, one each side: as in `Filter` in samples.ts. */
  private readonly lp = [[0, 0], [0, 0]];
  private lowL = 0;
  private lowR = 0;
  private hissL = 0;
  private hissR = 0;
  private hissed = 0;
  /** The hiss of one chunk, on its own. */
  private readonly hush = new Float64Array(CHUNK);
  private room = 1;
  private cutting = false;

  constructor(readonly sampleRate: number, reverb: BufferSource) {
    this.voices = Array.from({ length: KEYS }, () => new Key(sampleRate));
    this.reels = Array.from({ length: REELS }, (_, slot) => new Reel(slot, this.noise));
    this.reverb = new Reverb(reverb, sampleRate, CHUNK);
    this.master = new Master(sampleRate);
    this.slow = ease(0.05, sampleRate);
    this.drag = ease(DRAG, sampleRate);
    this.cut = 1 - Math.exp((-2 * Math.PI * 160) / sampleRate);
    this.airy = 1 - Math.exp((-2 * Math.PI * 500) / sampleRate);
    this.furnish();
  }

  private furnish() {
    // As in Beads: in rooms this small the reverb rings about 2.2 times as long as it is told to.
    this.reverb.set('t60', decay(this.p.space) / 2.2);
    this.reverb.set('damp', 0.4 + 0.35 * this.p.age);
  }

  private beatAt(time: number) {
    return this.beat + ((time - this.when) * this.bpm) / 60;
  }

  send(e: TapeEvent) {
    switch (e.type) {
      case 'tape': {
        const r = this.reels[e.source - 2];
        if (!r) return;
        // A new loop starts as it is. One that is held keeps where the hand has it, and a hand already there stays on it:
        // on the first touch of a visit the hand comes before the sound does. Taking a tape off lets go of its hand.
        if (!r.on) Object.assign(r, { speed: 1, back: 'free', heard: 0 });
        r.next = { view: { data: e.data, beats: Math.max(0.25, e.beats), start: e.start, lag: r.cur.data ? r.cur.lag : 0 }, at: e.at };
        return;
      }
      case 'erase': {
        const r = this.reels[e.source - 2];
        if (!r?.on) return;
        r.next = { view: BLANK, at: 0 };
        // A hand on it goes with it, or the next loop here would come in held.
        if (r.hand !== null) Object.assign(r, { hand: null, back: 'spin' });
        return;
      }
      case 'tempo':
        Object.assign(this, { beat: e.beat, when: e.time, bpm: e.bpm });
        return;
      case 'hand': {
        const r = this.reels[e.source - 2];
        if (!r) return;
        if (e.speed !== null) {
          r.hand = clamp(e.speed, 0, 1.25);
          return;
        }
        if (r.hand === null) return;
        r.hand = null;
        if (Math.abs(r.cur.lag) < 0.12 && r.speed > 0.6) r.back = 'glide';
        else {
          // It jumps to just behind where it should be, while it is too slow to be heard much, and comes up to speed right there.
          const s = clamp(r.speed, 0, 1);
          this.jump(r, -SPIN * (1 - s) * (1 - s) * 0.5 * (this.bpm / 60));
          r.back = 'spin';
        }
        return;
      }
      case 'level':
        this.toLevels[e.source] = e.level;
        return;
      case 'note': {
        const free = this.voices.find((v) => !v.active) ?? this.voices.reduce((a, b) => (b.level < a.level ? b : a));
        free.start(e.id, e.pitch, hz(e.pitch), e.vel);
        free.x = clamp((e.pitch - 36) / 60, 0, 1);
        return;
      }
      case 'damp':
        for (const v of this.voices) if (v.active && v.id === e.id) v.damp();
        return;
      case 'params':
        Object.assign(this.p, e.values);
        if ('space' in e.values || 'age' in e.values) this.furnish();
        return;
      case 'panic':
        for (const r of this.reels) {
          if (r.on) r.next = { view: BLANK, at: 0 };
          if (r.hand !== null) Object.assign(r, { hand: null, back: 'spin' });
        }
        for (const v of this.voices) if (v.active) v.damp();
        this.cutting = true;
    }
  }

  /** Puts a tape somewhere else at once, and fades across. */
  private jump(r: Reel, lag: number) {
    r.old = { ...r.cur };
    r.fade = 1;
    r.cur = { ...r.cur, lag };
  }

  get inside(): TapeInside {
    const on = this.reels.filter((r) => r.cur.data);
    return {
      running: on.length, held: on.filter((r) => r.hand !== null || r.speed < 0.98).length,
      keys: this.voices.filter((v) => v.active && v.level > 1e-4).length,
      hiss: this.hissed > 1e-7 ? 20 * Math.log10(this.hissed) : -Infinity, reverb: decay(this.p.space),
    };
  }

  process(outL: Float32Array, outR: Float32Array, layers?: Float32Array[]) {
    for (let at = 0; at < outL.length; at += CHUNK) this.chunk(outL, outR, at, layers);
  }

  /** How a tape moves over one chunk: what holds it, and how it comes back. Moves both of what it plays by as much. */
  private move(r: Reel, dt: number, bps: number) {
    const was = r.speed;
    if (r.hand !== null) {
      // A finger stops it in about a beat. Dragged, it follows the hand at once.
      if (r.hand < 0.5) r.speed = r.speed > r.hand ? Math.max(r.hand, r.speed - dt * bps) : Math.min(r.hand, r.speed + dt * bps);
      else r.speed += (r.hand - r.speed) * this.drag;
    } else if (r.back === 'spin') r.speed = Math.min(1, r.speed + dt / SPIN);
    else if (r.back === 'glide') r.speed += (1 + clamp(r.cur.lag * 2, -0.08, 0.08) - r.speed) * this.drag;
    const fell = (1 - (was + r.speed) / 2) * dt * bps;
    r.cur.lag += fell;
    r.old.lag += fell;
    const done = r.back === 'spin' ? r.speed >= 1 : r.back === 'glide' && Math.abs(r.cur.lag) < 5e-6 && Math.abs(r.speed - 1) < 2e-4;
    if (done && r.hand === null) {
      r.old.lag -= r.cur.lag;
      Object.assign(r, { speed: 1, back: 'free' });
      r.cur.lag = 0;
    }
  }

  private chunk(outL: Float32Array, outR: Float32Array, at: number, layers?: Float32Array[]) {
    const { p, reverb, master, levels, toLevels, busL, busR, tapes, keys, owns, sampleRate: sr } = this;
    const dt = CHUNK / sr;
    const time = this.time;
    const bps = this.bpm / 60;
    const step = bps / sr;
    const beat = this.beatAt(time);

    this.space += (p.space - this.space) * this.slow;
    this.age += (p.age - this.age) * this.slow;
    this.wow += (p.wow - this.wow) * this.slow;
    const g0 = loudness(this.volume);
    this.volume += (p.volume - this.volume) * this.slow;
    const g1 = loudness(this.volume);
    this.bend += (p.bend - this.bend) * this.slow;
    for (let k = 0; k < SOURCES; k++) levels[k] = Math.abs(toLevels[k] - levels[k]) < 1e-5 ? toLevels[k] : levels[k] + (toLevels[k] - levels[k]) * this.slow;
    const wow = this.wow;
    const flutter = 0.3 + 0.7 * wow;

    busL.fill(0);
    busR.fill(0);
    tapes.fill(0);
    keys.fill(0);
    let running = 0;
    const fading = 1 / (FADE * sr);
    for (const r of this.reels) {
      const own = owns[r.slot + 2];
      own.fill(0);
      if (r.next && r.next.at < time + dt) {
        r.old = r.cur;
        r.fade = 1;
        r.cur = r.next.view;
        r.next = undefined;
      }
      if (!r.on) {
        r.heard *= 0.99;
        continue;
      }
      const [s0, w0, lag0] = [r.speed, r.sway(time, wow, flutter), r.cur.lag];
      this.move(r, dt, bps);
      const [s1, w1, lag1] = [r.speed, r.sway(time + dt, wow, flutter), r.cur.lag];
      const behind = r.old.lag - r.cur.lag;
      // A tape gives out less the slower it goes, as a head only hears it move.
      const loud = (s: number) => (s >= 1 ? 1 : s <= 0 ? 0 : s ** 0.6);
      const [l0, l1] = [LOUD * levels[r.slot + 2] * loud(s0), LOUD * levels[r.slot + 2] * loud(s1)];
      running += Math.min(1, s1) * levels[r.slot + 2] * (r.cur.data ? 1 : 0);
      let top = 0;
      for (let i = 0; i < CHUNK; i++) {
        const u = i / CHUNK;
        const b = beat + i * step;
        const lag = lag0 + (lag1 - lag0) * u;
        const sway = w0 + (w1 - w0) * u;
        let x = read(r.cur, b, lag, sway, sr);
        if (r.fade > 0) {
          const w = r.fade * (Math.PI / 2);
          x = x * Math.cos(w) + read(r.old, b, lag + behind, sway, sr) * Math.sin(w);
          r.fade = Math.max(0, r.fade - fading);
        }
        const s = x * (l0 + (l1 - l0) * u);
        own[i] = s;
        tapes[i] += s;
        busL[i] += s * r.pl;
        busR[i] += s * r.pr;
        top = Math.max(top, Math.abs(s));
      }
      r.heard = Math.max(top, r.heard * 0.995);
      if (!r.cur.data && r.fade === 0) r.old = BLANK;
    }

    // Keys, bent by the wheel and swayed by the same wow as the tapes.
    const swayed = 1 + wow * WOW.reduce((n, [a, f]) => n + a * 2 * Math.PI * f * sine(f * time + 0.25), 0);
    const rate = 2 ** (this.bend / 12) * swayed;
    const mine = owns[0];
    mine.fill(0);
    for (const v of this.voices)
      if (v.active) for (let i = 0; i < CHUNK; i++) mine[i] += v.next(rate) * levels[0];
    for (let i = 0; i < CHUNK; i++) {
      keys[i] = mine[i];
      busL[i] += mine[i] * 0.7071;
      busR[i] += mine[i] * 0.7071;
    }

    // Hiss is of the tapes that run, so it goes with them.
    const hiss = 10 ** ((-70 + 26 * this.age) / 20) * Math.sqrt(running);
    this.hissed = hiss;
    // Age takes the highs off, from beyond hearing to a dull 3.5 kHz.
    const g = Math.tan((Math.PI * 18000 * 0.2 ** this.age) / sr);
    const a1 = 1 / (1 + g * (g + 1.4142));
    const a2 = g * a1;
    const a3 = g * a2;
    const drive = 1 + 2.5 * this.age;
    const send = 0.15 + 0.8 * this.space;
    const { hush: hissL } = this;
    for (let i = 0; i < CHUNK; i++) {
      this.hissL += this.airy * (this.noise.next() - this.hissL);
      this.hissR += this.airy * (this.noise.next() - this.hissR);
      const [nl, nr] = [(this.noise.next() - this.hissL) * hiss, (this.noise.next() - this.hissR) * hiss];
      hissL[i] = (nl + nr) * 0.5;
      const sides = [busL[i] + nl, busR[i] + nr];
      for (let c = 0; c < 2; c++) {
        const s = this.lp[c];
        const v3 = sides[c] - s[1];
        const v1 = a1 * s[0] + a2 * v3;
        const v2 = s[1] + a2 * s[0] + a3 * v3;
        s[0] = 2 * v1 - s[0];
        s[1] = 2 * v2 - s[1];
        sides[c] = this.sat[c].process(v2 * drive) / drive;
      }
      busL[i] = sides[0];
      busR[i] = sides[1];
      // The speck of noise keeps fading tails out of denormal numbers.
      const floor = this.noise.next() * 1e-9;
      // Lows stay out of the room, so that the beat stays clear in it.
      this.lowL += this.cut * (busL[i] + floor - this.lowL);
      this.lowR += this.cut * (busR[i] - floor - this.lowR);
      reverb.inL[i] = (busL[i] - this.lowL) * send + floor;
      reverb.inR[i] = (busR[i] - this.lowR) * send - floor;
    }
    reverb.process(CHUNK);
    const room0 = this.room;
    if (this.cutting) this.room = Math.max(0, room0 - CHUNK / (sr * 0.03));
    for (let i = 0; i < CHUNK; i++) {
      const u = (i + 1) / CHUNK;
      const gain = g0 + (g1 - g0) * u;
      const room = room0 + (this.room - room0) * u;
      const wetL = reverb.outL[i] * room;
      const wetR = reverb.outR[i] * room;
      master.process((busL[i] + wetL) * gain + 1e-9, (busR[i] + wetR) * gain + 1e-9);
      outL[at + i] = master.l;
      outR[at + i] = master.r;
      if (layers) {
        layers[0][at + i] = tapes[i] * gain;
        layers[1][at + i] = keys[i] * gain;
        layers[2][at + i] = hissL[i] * gain;
        layers[3][at + i] = (wetL + wetR) * 0.5 * gain;
        layers[4][at + i] = 0;
        for (let k = 0; k < SOURCES; k++) layers[LAYERS + k][at + i] = owns[k][i] * gain;
      }
    }
    if (!this.room) {
      reverb.clear();
      this.room = 1;
      this.cutting = false;
    }
    for (const r of this.reels) this.detail.set([r.cur.lag, r.speed, r.heard], r.slot * 3);
    this.time += dt;
  }
}

/** What a tape gives at the head, at a beat, between its samples. Nothing before it has started. */
function read(v: View, beat: number, lag: number, sway: number, sr: number) {
  const { data } = v;
  if (!data) return 0;
  const p = beat - v.start - lag;
  if (p < 0) return 0;
  const n = data.length;
  let x = ((p % v.beats) / v.beats) * n + sway * sr;
  x = ((x % n) + n) % n;
  const i = Math.floor(x);
  const f = x - i;
  const a = data[i === 0 ? n - 1 : i - 1], b = data[i], c = data[(i + 1) % n], d = data[(i + 2) % n];
  return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
}
