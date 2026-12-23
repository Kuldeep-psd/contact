const TABLE = 4096;
const SINE = Float32Array.from({ length: TABLE + 1 }, (_, i) => Math.sin((2 * Math.PI * i) / TABLE));

/** sin(2πx), from a table. `x` is in turns, so any number will do. */
export function sine(x: number) {
  const p = (x - Math.floor(x)) * TABLE;
  const i = p | 0;
  return SINE[i] + (SINE[i + 1] - SINE[i]) * (p - i);
}

/** Where the tine's own ring sits above the note. Not a whole number, which is what makes it a bell. */
const PING = 6.98;
const QUIET = 1e-5;

/**
 * One key of an electric piano: a hammer strikes a tine by a pickup. The note is a sine that the pickup bends into a bark
 * when struck hard, the bark dies first, then the note, slowly; a short high ping is the tine itself. The same voice plays
 * the keys on tape and your keys, so they sound alike.
 */
export class Tine {
  active = false;
  id = -1;
  pitch = 60;
  level = 0;
  damped = false;
  private phase = 0;
  /** The ping turns on its own, so it is not bound to the note. */
  private pingPhase = 0;
  private step = 0;
  private gain = 0;
  /** How far it has come up, and the rest: each a level, and how much of it is left after one sample. */
  private on = 0;
  private onStep = 0;
  private body = 0;
  private bodyKeep = 0;
  private long = 0;
  private longKeep = 0;
  private bark = 0;
  private barkKeep = 0;
  private ping = 0;
  private pingKeep = 0;
  private off = 1;
  private offKeep = 0;
  private warm = 0;
  private pings = true;

  constructor(private readonly sr: number) {}

  /** `hz` is the note, already tuned. `vel` runs 0..1. */
  start(id: number, pitch: number, hz: number, vel: number) {
    const { sr } = this;
    const v = Math.max(0, Math.min(1, vel));
    const keep = (seconds: number) => Math.exp(-1 / (sr * seconds));
    Object.assign(this, { active: true, damped: false, id, pitch, phase: 0, pingPhase: 0, on: 0, off: 1, body: 1, long: 1, ping: 1 });
    this.step = hz / sr;
    // High notes die sooner, and a little softer, as on the real thing.
    this.longKeep = keep(Math.max(0.8, Math.min(5, 3.4 * 2 ** ((48 - pitch) / 18))));
    this.bodyKeep = keep(0.32);
    this.bark = 0.15 + 2.3 * v * v;
    this.barkKeep = keep(0.11 + 0.08 * (1 - v));
    this.warm = 0.35 + 0.25 * v;
    this.pingKeep = keep(0.035 + 0.04 * (1 - v));
    this.pings = hz * PING < sr * 0.42;
    this.onStep = 1 / (sr * 0.0016);
    this.offKeep = keep(0.085);
    this.gain = 0.3 * v ** 1.4 * 10 ** ((60 - pitch) / 160);
  }

  /** Lets go of the key: the damper comes down. */
  damp() {
    this.damped = true;
  }

  /** One sample. `rate` bends it: 1 is the note itself. */
  next(rate = 1) {
    this.phase += this.step * rate;
    if (this.phase >= 1) this.phase -= 1;
    this.pingPhase += this.step * rate * PING;
    if (this.pingPhase >= 1) this.pingPhase -= 1;
    const { phase } = this;
    if (this.on < 1) this.on = Math.min(1, this.on + this.onStep);
    if (this.damped) this.off *= this.offKeep;
    this.body *= this.bodyKeep;
    this.long *= this.longKeep;
    this.bark *= this.barkKeep;
    this.ping *= this.pingKeep;
    const index = (this.bark + this.warm) * 0.16;
    const env = this.on * this.on * (3 - 2 * this.on) * this.off;
    let out = sine(phase + index * sine(phase)) * (0.5 * this.body + 0.5 * this.long);
    if (this.pings) out += 0.22 * this.ping * sine(this.pingPhase) * (this.bark + 0.2);
    const amp = env * this.gain * (0.5 * this.body + 0.5 * this.long);
    this.level = amp;
    if (amp < QUIET && this.on >= 1) this.active = false;
    return out * env * this.gain;
  }
}
