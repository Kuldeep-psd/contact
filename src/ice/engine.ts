import { Master, Noise } from '../synth/effects';
import { LAYERS, SOURCES, type Instrument, type Sounder } from '../synth/instrument';
import { Reverb } from '../synth/reverb';
import { CHUNK } from '../synth/voice';
import { ICE_SOUND, PARTIALS, VOICES, type IceEvent, type IceParams } from './events';

type Tap = Extract<IceEvent, { type: 'tap' }>;
type Rub = Extract<IceEvent, { type: 'rub' }>;

/** Near octaves and fifths, stretched a little as in thick glass. */
const RATIOS = [1, 2.003, 3.01, 4.17, 5.43];
/** How long each partial rings beside the first. */
const LASTS = [1, 0.62, 0.36, 0.2, 0.12];
/** Partials below this one are the body, the rest the shimmer. */
const BODY = 2;
/** Level of each partial's slightly sharper twin. Far enough below 1 that the pair never beats to silence. */
const TWIN = 0.4;
const QUIET = 1e-5;
/** Seconds without news after which a hand counts as lifted. */
const LAPSE = 0.15;

const hz = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12);
const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);
/** How much of the way to go in one chunk to arrive with this time constant. */
const ease = (seconds: number, sr: number) => 1 - Math.exp(-CHUNK / (sr * seconds));
const decay = (space: number) => 0.8 * 4.4 ** space;
const loudness = (volume: number) => volume * volume * 2.6;

/** What one chunk of sound is gathered in: the dry mix, what goes to the room, then each part in mono. */
class Bus {
  readonly l = new Float64Array(CHUNK);
  readonly r = new Float64Array(CHUNK);
  readonly farL = new Float64Array(CHUNK);
  readonly farR = new Float64Array(CHUNK);
  readonly body = new Float64Array(CHUNK);
  readonly shimmer = new Float64Array(CHUNK);
  readonly touch = new Float64Array(CHUNK);
  /** One voice before it is placed: body and shimmer, each with its twins apart, and touch. */
  readonly raw = {
    body: new Float64Array(CHUNK), bodyTwin: new Float64Array(CHUNK), shimmer: new Float64Array(CHUNK), shimmerTwin: new Float64Array(CHUNK), touch: new Float64Array(CHUNK),
  };
  clear() {
    this.l.fill(0); this.r.fill(0); this.farL.fill(0); this.farR.fill(0); this.body.fill(0); this.shimmer.fill(0); this.touch.fill(0);
  }
}

/** State-variable band-pass for the sound of contact. */
class Band {
  private a = 0;
  private b = 0;
  f = 0;
  clear() {
    this.a = this.b = 0;
  }
  process(x: number) {
    this.a += this.f * this.b;
    this.b += this.f * (x - this.a - 0.8 * this.b);
    return this.b;
  }
}

/** One sheet of ice: five pairs of sines that a tap or a rub gives energy, and the sound of the hand itself. */
class Sheet implements Sounder {
  active = false;
  id = -1;
  x = 0.5;
  y = 0.3;
  level = 0;
  source = 0;
  pitch = 60;
  target = 60;
  toX = 0.5;
  toY = 0.3;
  damp = 0;
  speed = 0;
  /** Seconds the first partial takes to fall by 60 dB. */
  ring = 1;
  /** Set when the decay has to be worked out again. */
  stale = true;
  /** Fading out at once: in a panic, or to make way for `next`. */
  ending = false;
  private next?: Tap;
  private fade = 1;
  private note = -1;
  /** Seconds until the hand counts as lifted. */
  private hold = 0;
  private rubbed = -Infinity;
  private hand = 0;
  private uneven = 0;

  readonly amp = new Float64Array(PARTIALS);
  /** Energy from taps that has yet to arrive in `amp`. */
  private readonly feed = new Float64Array(PARTIALS);
  private rise = 1;
  /** Where rubbing takes `amp`. */
  private readonly want = new Float64Array(PARTIALS);
  private readonly keep = new Float64Array(PARTIALS);
  /** Phasors: each partial, then each twin. */
  private readonly sin = new Float64Array(PARTIALS * 2);
  private readonly cos = new Float64Array(PARTIALS * 2);
  private readonly ds = new Float64Array(PARTIALS * 2);
  private readonly dc = new Float64Array(PARTIALS * 2);
  /** Left and right for the partials, then for their twins. */
  private readonly pan = new Float64Array(4);

  private readonly knock = new Band();
  private readonly scrape = new Band();
  /** The knock's envelope is the difference of a slow and a quick decay, so it starts from nothing. */
  private slow = 0;
  private quick = 0;
  private friction = 0;
  /** Noise with its highs taken off, so that contact never hisses. */
  private dull = 0;

  private readonly eases;

  constructor(private readonly sr: number, private readonly index: number, private readonly fresh: () => number) {
    const to = (seconds: number) => ease(seconds, sr);
    this.eases = { glide: to(0.007), move: to(0.04), swell: to(0.14), sink: to(0.8), hand: to(0.1), uneven: to(0.25), on: to(0.004), off: to(0.04), slow: 1 - to(0.005), quick: 1 - to(0.001), dull: 1 - Math.exp((-2 * Math.PI * 1600) / sr) };
    this.clear();
  }

  private clear() {
    this.active = this.ending = false;
    this.fade = 1;
    this.level = this.hold = this.speed = this.hand = this.uneven = this.slow = this.quick = this.friction = 0;
    this.amp.fill(0);
    this.feed.fill(0);
    this.knock.clear();
    this.scrape.clear();
    // Twins start a quarter turn behind and catch up, so a struck note blooms before it fades.
    this.sin.fill(0, 0, PARTIALS).fill(-1, PARTIALS);
    this.cos.fill(1, 0, PARTIALS).fill(0, PARTIALS);
  }

  /** Closes at once, whatever it was doing. */
  end() {
    this.next = undefined;
    this.ending = this.active;
    this.damp = 0;
    this.stale = true;
  }

  private wake(source: number) {
    if (!this.active) {
      this.x = this.toX;
      this.y = this.toY;
      this.pitch = this.target;
      this.pan[0] = -1;
    }
    this.active = true;
    this.source = source;
  }

  /** How far each partial lies below the last. Low notes keep more, to be heard on small speakers; high ones less, to stay soft. */
  private fall(bright: number) {
    return 10 ** (-clamp(12 - 9 * bright + (this.target - 55) / 5, 3.5, 20) / 20);
  }

  private loud() {
    return 10 ** ((57 - this.target) / 160);
  }

  tap(e: Tap, p: IceParams) {
    const pitch = e.pitch ?? this.next?.pitch ?? this.target;
    if (this.active && (this.ending || Math.abs(pitch - this.target) > 1e-3)) {
      this.next = { ...e, pitch };
      this.ending = true;
      return;
    }
    this.target = pitch;
    const source = e.source ?? 0;
    // An answer softer than what a part still has ringing here is not heard as a player of its own.
    this.wake(source === 1 && this.source > 1 && this.active && e.vel ** 1.3 * this.loud() < this.amp[0] ? this.source : source);
    this.id = this.fresh();
    const strike = e.soft ? 0 : p.strike;
    this.rise = ease(e.soft ? 0.045 : 0.0012 * 14 ** (1 - strike), this.sr);
    const fall = this.fall(0.5 * e.bright + 0.35 * p.tone + 0.25 * e.vel - (e.soft ? 0.2 : 0));
    let add = e.vel ** 1.3 * this.loud();
    let top = 1.25 * this.loud();
    for (let k = 0; k < PARTIALS; k++) {
      // The nearer to the top it already rings, the less a tap adds.
      this.feed[k] += add * Math.max(0, 1 - (this.amp[k] + this.feed[k]) / top);
      add *= fall;
      top *= fall;
    }
    const knock = strike * e.vel * 3;
    this.slow += knock;
    this.quick += knock;
    // Woody even on the highest notes, where it would otherwise follow them up into a hiss.
    this.knock.f = 2 * Math.sin((Math.PI * Math.min(1200, 330 + 260 * e.bright + 220 * p.tone + 0.6 * hz(this.target))) / this.sr);
  }

  rub(e: Rub, p: IceParams, now: number) {
    // A hand that rests on silent ice makes no sound.
    if (this.ending || (!this.active && !e.speed)) return;
    this.wake(e.source ?? 0);
    if (now - this.rubbed >= 0.5) this.id = this.fresh();
    this.rubbed = now;
    this.hold = LAPSE;
    this.speed = e.speed;
    const fall = this.fall(0.25 * e.bright + 0.35 * p.tone + 0.35 * e.speed);
    let want = 0.5 * e.speed ** 0.8 * this.loud();
    for (let k = 0; k < PARTIALS; k++) {
      this.want[k] = want;
      want *= fall;
    }
    this.scrape.f = 2 * Math.sin((Math.PI * (700 + 500 * e.speed + 300 * p.tone)) / this.sr);
  }

  private tune(note: number, ring: number) {
    const { sr, index } = this;
    this.note = note;
    this.stale = false;
    const free = clamp(9 * 2 ** ((40 - note) / 26), 1.5, 12) * 9 ** (ring - 0.5);
    for (let k = 0; k < PARTIALS; k++) {
      const rate = 1 / (free * LASTS[k]) + this.damp / 0.9;
      if (!k) this.ring = 1 / rate;
      this.keep[k] = 10 ** ((-3 * rate * CHUNK) / sr);
      const f = hz(note) * RATIOS[k];
      if (f > sr * 0.45) this.keep[k] = 0;
      for (let j = k; j < PARTIALS * 2; j += PARTIALS) {
        const step = (2 * Math.PI * (j === k ? f : f + 0.3 + 0.11 * k + 0.03 * (index % 5))) / sr;
        this.ds[j] = Math.sin(step);
        this.dc[j] = Math.cos(step);
      }
    }
  }

  /** Adds one chunk to the bus. */
  render(bus: Bus, own: Float64Array, bend: number, p: IceParams, noise: Noise) {
    const { amp, feed, want, keep, sin, cos, ds, dc, pan, eases } = this;
    this.pitch = Math.abs(this.target - this.pitch) < 1e-3 ? this.target : this.pitch + (this.target - this.pitch) * eases.glide;
    if (this.stale || this.pitch + bend !== this.note) this.tune(this.pitch + bend, p.ring);

    const rubbing = this.hold > 0;
    if (rubbing) this.hold -= CHUNK / this.sr;
    else this.speed = 0;
    this.hand += (+rubbing - this.hand) * eases.hand;
    if (this.hand > 1e-3) this.uneven += (noise.next() - this.uneven) * eases.uneven;

    const { body, bodyTwin, shimmer, shimmerTwin, touch } = bus.raw;
    body.fill(0); bodyTwin.fill(0); shimmer.fill(0); shimmerTwin.fill(0); touch.fill(0);
    let sum = 0;
    for (let k = 0; k < PARTIALS; k++) {
      let a = amp[k];
      let to = a * keep[k];
      if (rubbing && keep[k]) to = a < want[k] ? a + (want[k] - a) * eases.swell : to + (want[k] - to) * eases.sink;
      const come = feed[k] * this.rise;
      feed[k] = feed[k] < QUIET || !keep[k] ? 0 : feed[k] - come;
      if (keep[k]) to += come;
      if (to < QUIET && !feed[k] && !(rubbing && want[k] > QUIET)) to = 0;
      amp[k] = to;
      sum += to;
      if (!a && !to) continue;
      const step = (to - a) / CHUNK;
      const j = k + PARTIALS;
      const main = k < BODY ? body : shimmer;
      const twin = k < BODY ? bodyTwin : shimmerTwin;
      const ds1 = ds[k], dc1 = dc[k], ds2 = ds[j], dc2 = dc[j];
      let s1 = sin[k], c1 = cos[k], s2 = sin[j], c2 = cos[j];
      for (let i = 0; i < CHUNK; i++) {
        const t1 = s1 * dc1 + c1 * ds1;
        c1 = c1 * dc1 - s1 * ds1;
        s1 = t1;
        const t2 = s2 * dc2 + c2 * ds2;
        c2 = c2 * dc2 - s2 * ds2;
        s2 = t2;
        a += step;
        main[i] += s1 * a;
        twin[i] += s2 * a * TWIN;
      }
      sin[k] = s1; cos[k] = c1; sin[j] = s2; cos[j] = c2;
    }

    const knock0 = this.slow - this.quick;
    this.slow *= eases.slow;
    this.quick *= eases.quick;
    const friction0 = this.friction;
    // The hand is heard best before the ice starts to sing. What was kept comes round without it: there is no hand then.
    const friction = rubbing && !this.source ? 0.2 * this.speed ** 0.7 * (2.5 - 1.5 * this.hand) : 0;
    this.friction += (friction - friction0) * (friction > friction0 ? eases.on : eases.off);
    const touching = this.slow > QUIET || this.friction > QUIET;
    if (touching) {
      const dk = (this.slow - this.quick - knock0) / CHUNK;
      const df = (this.friction - friction0) / CHUNK;
      for (let i = 0; i < CHUNK; i++) {
        const white = (this.dull += this.eases.dull * (noise.next() - this.dull));
        touch[i] = this.knock.process(white * (knock0 + dk * i)) + this.scrape.process(white * (friction0 + df * i));
      }
    } else if (this.slow || this.friction) {
      this.slow = this.quick = this.friction = 0;
      this.knock.clear();
      this.scrape.clear();
    }

    // Distance softens the dry sound and leaves more of the room around it.
    this.x += (this.toX - this.x) * eases.move;
    this.y += (this.toY - this.y) * eases.move;
    if (this.ending) this.fade = Math.max(0, this.fade - CHUNK / (this.sr * 0.006));
    const gain = 0.16 * (1 - 0.45 * this.y) * (1 + 8 * this.uneven * this.hand) * this.fade ** 2 * (3 - 2 * this.fade);
    const far = (0.6 + 0.8 * this.y) / (1 - 0.45 * this.y);
    const apart = this.index % 2 ? 0.06 : -0.06;
    const main = (0.2 + 0.6 * this.x - apart) * Math.PI * 0.5;
    const twin = (0.2 + 0.6 * this.x + apart) * Math.PI * 0.5;
    const l1 = Math.cos(main) * gain, r1 = Math.sin(main) * gain, l2 = Math.cos(twin) * gain, r2 = Math.sin(twin) * gain;
    const fresh = pan[0] < 0;
    let ml = fresh ? l1 : pan[0], mr = fresh ? r1 : pan[1], tl = fresh ? l2 : pan[2], tr = fresh ? r2 : pan[3];
    const dml = (l1 - ml) / CHUNK, dmr = (r1 - mr) / CHUNK, dtl = (l2 - tl) / CHUNK, dtr = (r2 - tr) / CHUNK;
    for (let i = 0; i < CHUNK; i++) {
      ml += dml; mr += dmr; tl += dtl; tr += dtr;
      const near = body[i] + shimmer[i] + touch[i];
      const beside = bodyTwin[i] + shimmerTwin[i];
      const l = near * ml + beside * tl;
      const r = near * mr + beside * tr;
      bus.l[i] += l;
      bus.r[i] += r;
      bus.farL[i] += l * far;
      bus.farR[i] += r * far;
      bus.body[i] += body[i] * (ml + mr) + bodyTwin[i] * (tl + tr);
      bus.shimmer[i] += shimmer[i] * (ml + mr) + shimmerTwin[i] * (tl + tr);
      bus.touch[i] += touch[i] * (ml + mr);
      own[i] += l + r;
    }
    pan[0] = l1; pan[1] = r1; pan[2] = l2; pan[3] = r2;
    this.level = sum * gain;

    if (!this.fade) {
      const { next } = this;
      this.next = undefined;
      this.clear();
      if (next) this.tap(next, p);
    } else if (!sum && !touching && !rubbing && !this.feed.some((x) => x)) this.clear();
  }
}

/** What the engine is doing right now, for display. */
export interface IceInside {
  /** The loudest sheet's lowest partial in Hz, and how many seconds that takes to fall by 60 dB. */
  body: number;
  ring: number;
  /** The fastest rubbing, 0 to 1. */
  rub: number;
  /** Seconds. */
  reverb: number;
  /** How far the master turns things down, in dB. */
  squeeze: number;
}

export class IceEngine implements Instrument<IceEvent> {
  time = 0;
  readonly voices: Sheet[];
  /** The level of every partial of every voice, about 1 at most. */
  readonly detail = new Float32Array(VOICES * PARTIALS);
  private readonly p: IceParams = { ...ICE_SOUND };
  private queue: (Tap | Rub)[] = [];
  private readonly bus = new Bus();
  private readonly owns = Array.from({ length: SOURCES }, () => new Float64Array(CHUNK));
  /** Which sources have a voice sounding in this chunk; the others are silent and need no mixing. */
  private readonly heard = new Uint8Array(SOURCES);
  private readonly noise = new Noise(11);
  private readonly slow: number;
  private readonly quick: number;
  private readonly reverb: Reverb;
  private readonly master: Master;
  private space = ICE_SOUND.space;
  private volume = ICE_SOUND.volume;
  private bend = 0;
  private ids = 0;
  /** 1 down to 0 while a panic fades the room out, then it is emptied. */
  private room = 1;
  private cutting = false;

  constructor(readonly sampleRate: number, reverb: BufferSource) {
    this.voices = Array.from({ length: VOICES }, (_, i) => new Sheet(sampleRate, i, () => ++this.ids));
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

  send(e: IceEvent) {
    switch (e.type) {
      case 'tune':
        e.pitches.forEach((pitch, i) => (this.voices[i].target = pitch));
        return;
      case 'place':
        e.xs.forEach((x, i) => (this.voices[i].toX = x));
        e.ys.forEach((y, i) => (this.voices[i].toY = y));
        return;
      case 'tap':
      case 'rub':
        if (e.at !== undefined && e.at > this.time) this.queue.push(e);
        else if (e.type === 'tap') this.voices[e.voice].tap(e, this.p);
        else this.voices[e.voice].rub(e, this.p, this.time);
        return;
      case 'damp':
        this.voices[e.voice].damp = e.amount;
        this.voices[e.voice].stale = true;
        return;
      case 'params':
        Object.assign(this.p, e.values);
        for (const v of this.voices) v.stale = true;
        this.furnish();
        return;
      case 'calm':
        this.queue = this.queue.filter((q) => (e.source ?? q.source ?? 0) !== (q.source ?? 0) || (e.voice ?? q.voice) !== q.voice || (e.hand && !(q.type === 'tap' && q.hand)));
        return;
      case 'panic':
        this.queue.length = 0;
        for (const v of this.voices) v.end();
        this.cutting = true;
    }
  }

  get inside(): IceInside {
    const loudest = this.voices.reduce((a, v) => (v.level > a.level ? v : a));
    return {
      body: hz(loudest.pitch + this.bend), ring: loudest.ring, rub: Math.max(...this.voices.map((v) => v.speed)),
      reverb: decay(this.p.space), squeeze: 20 * Math.log10(this.master.squeeze),
    };
  }

  process(outL: Float32Array, outR: Float32Array, layers?: Float32Array[]) {
    for (let at = 0; at < outL.length; at += CHUNK) this.chunk(outL, outR, at, layers);
    for (let v = 0; v < VOICES; v++) for (let k = 0; k < PARTIALS; k++) this.detail[v * PARTIALS + k] = this.voices[v].amp[k];
  }

  private chunk(outL: Float32Array, outR: Float32Array, at: number, layers?: Float32Array[]) {
    const { p, bus, reverb, master, sampleRate: sr } = this;
    for (let i = 0; i < this.queue.length; ) {
      if (this.queue[i].at! > this.time) i++;
      else this.send(this.queue.splice(i, 1)[0]);
    }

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
        v.render(bus, this.owns[v.source], this.bend, p, this.noise);
      }

    const send = 0.12 + 0.4 * this.space;
    for (let i = 0; i < CHUNK; i++) {
      // The speck of noise keeps fading tails out of denormal numbers, which are very slow to compute.
      const floor = this.noise.next() * 1e-9;
      reverb.inL[i] = bus.farL[i] * send + floor;
      reverb.inR[i] = bus.farR[i] * send - floor;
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
        layers[0][at + i] = bus.body[i] * mono;
        layers[1][at + i] = bus.shimmer[i] * mono;
        layers[2][at + i] = bus.touch[i] * mono;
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
