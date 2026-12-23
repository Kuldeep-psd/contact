import { Chord, Interval, Note } from 'tonal';
import { Noise, softclip } from '../synth/effects';
import { Tuning } from '../tuning';
import { sine, Tine } from './tine';

/** What there is to put on tape without bringing your own: each made here, in the key and at the tempo. */
export const SAMPLES = [
  { name: 'keys', label: 'Keys', beats: 16 },
  { name: 'drums', label: 'Drums', beats: 8 },
  { name: 'bass', label: 'Bass', beats: 16 },
  { name: 'ooh', label: 'Ooh', beats: 12 },
  { name: 'guitar', label: 'Guitar', beats: 8 },
  { name: 'bells', label: 'Bells', beats: 8 },
  { name: 'dust', label: 'Dust', beats: 8 },
] as const;
export type Made = (typeof SAMPLES)[number]['name'];
export const MADE = SAMPLES.map((s) => s.name as string);

/** Sound to put on tape: `beats` of it at `bpm`, mono. One that is `round` was made to go round, its end running into its start. */
export interface Sample {
  name: string;
  label: string;
  beats: number;
  bpm: number;
  data: Float32Array;
  round: boolean;
}

/** What a sample is made in. */
export interface By {
  key: string;
  scale: string;
  temperament: 'equal' | 'just';
  a4: number;
  bpm: number;
}

/** Scales that sound minor, so the chords are too. */
const MINOR = /minor|dorian|phrygian|hirajoshi|in-sen/;
/** Beats of sound that may ring past the end, which go round to the start. */
const TAIL = 4;

/** A state-variable filter, which stays steady while its frequency moves. */
class Filter {
  private a1 = 0;
  private a2 = 0;
  private a3 = 0;
  private k = 1;
  private s1 = 0;
  private s2 = 0;
  low = 0;
  band = 0;
  constructor(private readonly sr: number, hz = 1000, q = 0.7) {
    this.set(hz, q);
  }
  set(hz: number, q: number) {
    const g = Math.tan((Math.PI * Math.min(hz, this.sr * 0.45)) / this.sr);
    this.k = 1 / q;
    this.a1 = 1 / (1 + g * (g + this.k));
    this.a2 = g * this.a1;
    this.a3 = g * this.a2;
  }
  run(x: number) {
    const v3 = x - this.s2;
    const v1 = this.a1 * this.s1 + this.a2 * v3;
    const v2 = this.s2 + this.a2 * this.s1 + this.a3 * v3;
    this.s1 = 2 * v1 - this.s1;
    this.s2 = 2 * v2 - this.s2;
    this.low = v2;
    this.band = v1;
    return x - this.k * v1 - v2;
  }
}

/** Every sample is a loop of so many beats: it is written out with room to ring past its end, which then goes round to its start. */
class Loop {
  readonly per: number;
  readonly length: number;
  readonly out: Float32Array;
  constructor(readonly beats: number, readonly bpm: number, readonly sr: number) {
    this.per = (60 / bpm) * sr;
    this.length = Math.round(beats * this.per);
    this.out = new Float32Array(this.length + Math.ceil(TAIL * this.per));
  }
  at(beat: number) {
    return Math.round(beat * this.per);
  }
  /** Runs a filter or a curve over everything, before it goes round. */
  each(f: (x: number, i: number) => number) {
    const { out } = this;
    for (let i = 0; i < out.length; i++) out[i] = f(out[i], i);
  }
  /** How often something that sways must, to come round with the loop. */
  sway(hz: number) {
    const seconds = this.length / this.sr;
    return Math.max(1, Math.round(hz * seconds)) / seconds;
  }
  done(rms: number, peak = 0.9) {
    const { out, length } = this;
    const data = out.slice(0, length);
    for (let i = length; i < out.length; i++) data[(i - length) % length] += out[i];
    let [sum, top] = [0, 0];
    for (const v of data) {
      sum += v * v;
      top = Math.max(top, Math.abs(v));
    }
    // To one loudness, as long as no moment of it then goes over the peak.
    const gain = Math.min(10 ** (rms / 20) / Math.sqrt(sum / length + 1e-20), peak / (top + 1e-20));
    for (let i = 0; i < length; i++) data[i] *= gain;
    return data;
  }
}

const tuned = (by: By) => {
  let tuning: Tuning;
  try {
    tuning = new Tuning({ key: by.key, scale: by.scale, octave: 3, temperament: by.temperament });
  } catch {
    tuning = new Tuning({ key: 'D', scale: 'minor pentatonic', octave: 3, temperament: by.temperament });
  }
  return { tuning, hz: (pitch: number) => by.a4 * 2 ** ((tuning.tune(pitch) - 69) / 12) };
};

/** Four chords for four bars, as lo-fi has them: sevenths and ninths. Each is its root, low, and the rest close together above. */
export function chords(by: By) {
  const tonic = Note.chroma(by.key) ?? 2;
  const steps: [number, string][] = MINOR.test(by.scale) ? [[0, 'm9'], [5, 'm9'], [10, '9sus4'], [3, 'maj9']] : [[2, 'm9'], [7, '13'], [0, 'maj9'], [9, 'm9']];
  return steps.map(([step, type]) => {
    const root = (tonic + step) % 12;
    let tones = Chord.getChord(type, 'C').intervals.map((i) => Interval.semitones(i)!).filter((s) => s % 12);
    // Four above the root at most: the fifth is what goes.
    if (tones.length > 4) tones = tones.filter((s) => s !== 7);
    const near = (pc: number, to: number) => to + ((((pc - to) % 12) + 18) % 12) - 6;
    return { root: near(root, 46), upper: tones.map((s) => near(root + s, 66)).sort((a, b) => a - b) };
  });
}

function keys(by: By, sr: number) {
  const loop = new Loop(16, by.bpm, sr);
  const { hz } = tuned(by);
  const tine = new Tine(sr);
  const noise = new Noise(5);
  const strike = (beat: number, pitches: number[], beats: number, vel: number) =>
    pitches.forEach((pitch, k) => {
      // Rolled a little, bottom to top, and a little behind the beat.
      const from = loop.at(beat + 0.035) + Math.round(sr * (0.011 * k + 0.003 * noise.next()));
      const to = from + loop.at(beats);
      tine.start(0, pitch, hz(pitch), vel * (1 + 0.06 * noise.next()) * (k ? 0.92 : 1));
      for (let i = from; i < loop.out.length && tine.active; i++) {
        if (i === to) tine.damp();
        loop.out[i] += tine.next();
      }
    });
  chords(by).forEach(({ root, upper }, bar) => {
    const at = bar * 4;
    strike(at, [root], 3.8, 0.62);
    strike(at, upper, 2.3, 0.6);
    strike(at + 2.5, upper.slice(1), 1.25, 0.42);
    if (bar % 2) strike(at + 3.5, upper.slice(-2), 0.4, 0.34);
  });
  // A slow tremolo, and highs gone soft as on a worn record.
  const trem = loop.sway(4.4) / sr;
  const [a, b] = [new Filter(sr, 5200, 0.6), new Filter(sr, 140, 0.6)];
  loop.each((x, i) => {
    a.run(x * (1 - 0.13 * (0.5 + 0.5 * sine(i * trem))));
    b.run(a.low);
    return softclip(1.3 * (a.low - 0.35 * b.low)) / 1.3;
  });
  return loop.done(-20);
}

/** A boom bap beat: kick, snare, hats, swung. Two bars, as `steps` of sixteenths. */
const BEAT = {
  kick: { 0: 1, 10: 0.78, 16: 1, 23: 0.5, 26: 0.84 },
  snare: { 4: 0.92, 12: 0.95, 15: 0.2, 20: 0.9, 28: 1, 30: 0.16 },
  hat: { 0: 0.55, 2: 0.36, 4: 0.5, 6: 0.36, 7: 0.2, 8: 0.55, 10: 0.36, 12: 0.5, 13: 0.22, 16: 0.55, 18: 0.36, 20: 0.5, 22: 0.36, 24: 0.55, 26: 0.36, 28: 0.5, 29: 0.25, 31: 0.2 },
  open: { 14: 0.34 },
} as const;
const SWING = 0.58;

function drums(by: By, sr: number) {
  const loop = new Loop(8, by.bpm, sr);
  const noise = new Noise(11);
  const { out } = loop;
  const hit = (step: number, length: number, f: (t: number, i: number) => number) => {
    const beat = Math.floor(step / 2) * 0.5 + (step % 2 ? SWING * 0.5 : 0);
    const from = loop.at(beat) + Math.round(sr * 0.002 * noise.next());
    const n = Math.round(length * sr);
    for (let i = 0; i < n && from + i < out.length; i++) out[from + i] += f(i / sr, i);
  };
  for (const [step, vel] of Object.entries(BEAT.kick)) {
    let phase = 0;
    const click = new Filter(sr, 2500);
    hit(+step, 0.6, (t) => {
      phase += (44 + 105 * Math.exp(-t / 0.03)) / sr;
      const body = sine(phase) * Math.exp(-t / 0.29) * Math.min(1, t / 0.0006);
      click.run(noise.next());
      return vel * softclip(1.7 * body + 0.5 * click.low * Math.exp(-t / 0.002)) * 0.95;
    });
  }
  for (const [step, vel] of Object.entries(BEAT.snare)) {
    const [band, high] = [new Filter(sr, 2100, 0.8), new Filter(sr, 900, 0.7)];
    let [p1, p2] = [0, 0];
    hit(+step, 0.4, (t) => {
      p1 += (178 + 30 * Math.exp(-t / 0.01)) / sr;
      p2 += 329 / sr;
      const tone = (0.55 * sine(p1) * Math.exp(-t / 0.055) + 0.22 * sine(p2) * Math.exp(-t / 0.035)) * Math.min(1, t / 0.0008);
      band.run(noise.next());
      const rattle = high.run(band.band) * Math.exp(-t / 0.12) * 1.3;
      return vel ** 1.3 * softclip(1.4 * (tone + rattle)) * 0.75;
    });
  }
  for (const [kind, last] of [['hat', 0.028], ['open', 0.16]] as const)
    for (const [step, vel] of Object.entries(BEAT[kind])) {
      const [a, b] = [new Filter(sr, 7200, 0.7), new Filter(sr, 10500, 1.2)];
      hit(+step, last * 6, (t) => {
        b.run(a.run(noise.next()));
        return vel * (0.6 * b.band + 0.25 * a.run(0)) * Math.exp(-t / last) * Math.min(1, t / 0.0005) * 0.5;
      });
    }
  const soft = new Filter(sr, 9500, 0.6);
  loop.each((x) => {
    soft.run(x);
    return soft.low;
  });
  return loop.done(-17, 0.8);
}

function bass(by: By, sr: number) {
  const loop = new Loop(16, by.bpm, sr);
  const { hz } = tuned(by);
  const roots = chords(by).map(({ root }) => root - 12 * Math.round((root - 38) / 12));
  const play = (beat: number, beats: number, pitch: number, vel: number) => {
    const from = loop.at(beat);
    const to = from + loop.at(beats);
    const f = hz(pitch) / sr;
    let phase = 0;
    for (let i = from; i < Math.min(loop.out.length, to + sr * 0.08); i++) {
      const t = (i - from) / sr;
      // Slides up into the note from just below it.
      phase += f * 2 ** ((-0.4 * Math.exp(-t / 0.018)) / 12);
      const env = Math.min(1, t / 0.006) * (0.75 + 0.25 * Math.exp(-t / 0.25)) * (i < to ? 1 : Math.exp(-(i - to) / (sr * 0.03)));
      loop.out[i] += vel * env * softclip(1.4 * (sine(phase) + 0.2 * sine(2 * phase) + 0.05 * sine(3 * phase)));
    }
  };
  roots.forEach((root, bar) => {
    const next = roots[(bar + 1) % 4];
    const at = bar * 4;
    play(at, 1.4, root, 0.9);
    play(at + 1.5, 0.4, root, 0.55);
    play(at + 2.5, 0.85, root + 7 - (root + 7 > 47 ? 12 : 0), 0.75);
    play(at + 3.5, 0.4, next + (next > root ? -1 : 1), 0.55);
  });
  return loop.done(-19);
}

/** Voices singing "ooh", a band-limited buzz through the shape of the mouth, swelling twice. */
function ooh(by: By, sr: number) {
  const loop = new Loop(12, by.bpm, sr);
  const { hz } = tuned(by);
  const noise = new Noise(23);
  const root = (Note.chroma(by.key) ?? 2) + 48;
  const voice = new Float32Array(loop.out.length);
  const breath = new Float32Array(loop.out.length);
  for (const [k, pitch] of [root, root + 7, root + 14, root + 19].entries())
    for (const detune of [-5, 5]) {
      const f = hz(pitch) * 2 ** (detune / 1200) / sr;
      let phase = (k * 0.31 + (detune > 0 ? 0.5 : 0)) % 1;
      const wobble = loop.sway(5 + 0.3 * k) / sr;
      for (let i = 0; i < voice.length; i++) {
        phase += f * (1 + 0.0025 * sine(i * wobble + k * 0.2));
        if (phase >= 1) phase -= 1;
        // A saw with its corner rounded off, so nothing folds back.
        let v = 2 * phase - 1;
        if (phase < f) {
          const t = phase / f;
          v -= t + t - t * t - 1;
        } else if (phase > 1 - f) {
          const t = (phase - 1) / f;
          v -= t * t + t + t + 1;
        }
        voice[i] += v * (k ? 0.8 : 1);
      }
    }
  // Two long breaths that overlap, so it never quite stops.
  const swell = (beat: number) => {
    const [a, b] = [loop.at(beat), loop.at(beat + 7)];
    for (let i = a; i < b && i < breath.length; i++) {
      const u = (i - a) / (b - a);
      breath[i] += Math.sin(Math.PI * Math.min(1, u / 0.3, (1 - u) / 0.36) * 0.5) ** 2;
    }
  };
  swell(0);
  swell(6);
  const formants = [new Filter(sr), new Filter(sr), new Filter(sr)];
  const mouth = loop.sway(1 / ((6 * 60) / by.bpm)) / sr;
  loop.each((_, i) => {
    if (i % 64 === 0) {
      // From "oo" to "oh" and back.
      const o = 0.5 - 0.5 * sine(i * mouth + 0.25);
      formants[0].set(300 + 150 * o, 6);
      formants[1].set(870 - 70 * o, 9);
      formants[2].set(2240 + 590 * o, 12);
    }
    const x = (voice[i] + 0.15 * noise.next()) * breath[i];
    return [1, 0.4, 0.08].reduce((sum, g, k) => (formants[k].run(x), sum + g * formants[k].band), 0);
  });
  return loop.done(-24);
}

/** A string plucked and left to ring: a delay as long as the note, fed back through a gentle low-pass. */
function pluck(out: Float32Array, from: number, f: number, vel: number, length: number, sr: number, noise: Noise) {
  const period = sr / f;
  const whole = Math.floor(period - 0.5 - 0.1);
  const part = period - 0.5 - whole;
  const c = (1 - part) / (1 + part);
  const line = new Float32Array(whole + 2);
  // A pick of noise, darker when soft.
  let dark = 0;
  const pick = 0.25 + 0.55 * vel;
  for (let i = 0; i < whole; i++) line[i] = (dark += pick * (noise.next() - dark));
  let [at, last, x1, y1] = [0, 0, 0, 0];
  const keep = 0.9985 * Math.min(1, 0.9995 + f / 1e6);
  const end = Math.min(out.length, from + length + Math.round(sr * 0.25));
  for (let i = from; i < end; i++) {
    const read = line[at];
    const avg = 0.5 * (read + last);
    last = read;
    // An all-pass for the part of a sample the delay cannot hold, so it is in tune.
    const y = c * avg + x1 - c * y1;
    x1 = avg;
    y1 = y;
    const damp = i < from + length ? keep : 0.985;
    line[at] = y * damp;
    at = (at + 1) % whole;
    out[i] += read * vel;
  }
}

function guitar(by: By, sr: number) {
  const loop = new Loop(8, by.bpm, sr);
  const { tuning, hz } = tuned(by);
  const noise = new Noise(41);
  const notes = [[0, 0, 0.7, 1.6], [0.75, 4, 0.5, 1], [1.5, 2, 0.55, 1], [2.5, 7, 0.6, 1.3], [3.25, 5, 0.45, 0.8], [4, 2, 0.65, 1.5], [4.75, 4, 0.5, 1], [5.5, 6, 0.5, 1], [6.5, 4, 0.55, 1.2], [7.5, 3, 0.38, 0.5]];
  for (const [beat, step, vel, beats] of notes) {
    const pitch = tuning.note(step + tuning.size).pitch;
    pluck(loop.out, loop.at(beat + 0.02), hz(Math.round(pitch)), vel, loop.at(beats), sr, noise);
  }
  const [warm, body] = [new Filter(sr, 4200, 0.6), new Filter(sr, 220, 1.4)];
  loop.each((x) => {
    warm.run(x);
    body.run(warm.low);
    return warm.low + 0.35 * body.band;
  });
  return loop.done(-24);
}

/** A music box, high and soft: each note a few partials that are not quite in tune with each other, as in a metal bar. */
function bells(by: By, sr: number) {
  const loop = new Loop(8, by.bpm, sr);
  const { tuning, hz } = tuned(by);
  const parts = [[1, 1, 1.9], [2.756, 0.4, 0.6], [5.404, 0.18, 0.25], [8.933, 0.07, 0.12]];
  const notes = [[0, 4, 0.55], [1.5, 2, 0.4], [2, 7, 0.5], [3, 5, 0.35], [4, 4, 0.5], [5.5, 2, 0.4], [6, 1, 0.45], [7, 0, 0.35]];
  for (const [beat, step, vel] of notes) {
    const f = hz(Math.round(tuning.note(step + 2 * tuning.size).pitch));
    const from = loop.at(beat);
    for (const [ratio, amp, last] of parts) {
      if (f * ratio > sr * 0.42) continue;
      const keep = Math.exp(-1 / (sr * last));
      let level = vel * amp;
      for (let i = 0; i < loop.out.length - from && level > 2e-4 * vel; i++) {
        level *= keep;
        loop.out[from + i] += level * sine((i * f * ratio) / sr) * Math.min(1, i / (sr * 0.001));
      }
    }
  }
  return loop.done(-27);
}

/** The surface of an old record: a bed of soft noise, and crackle, mostly small. */
function dust(by: By, sr: number) {
  const loop = new Loop(8, by.bpm, sr);
  const noise = new Noise(59);
  const u = () => noise.next() * 0.5 + 0.5;
  const { out, length } = loop;
  for (let k = 0; k < 8 * 9; k++) {
    const from = Math.floor(u() * length);
    const big = u() ** 7;
    const ring = new Filter(sr, 1800 + 4000 * u() * (1 - big), 1.5);
    const n = Math.round(sr * (0.0003 + 0.0012 * u()));
    const sign = noise.next() > 0 ? 1 : -1;
    for (let i = 0; i < n * 4; i++) {
      ring.run(i < n ? noise.next() : 0);
      out[from + i] += sign * (0.06 + 0.9 * big) * ring.band * Math.exp(-i / n);
    }
  }
  // The bed goes on under the end and the start, so it fades across where they meet.
  const [low, high] = [new Filter(sr, 3500, 0.6), new Filter(sr, 280, 0.6)];
  const join = Math.round(sr * 0.05);
  const bed = new Float32Array(length + join);
  for (let i = 0; i < bed.length; i++) {
    low.run(noise.next());
    high.run(low.low);
    bed[i] = (low.low - high.low) * 0.05;
  }
  for (let i = 0; i < length; i++) {
    const w = i < join ? Math.sin((Math.PI / 2) * (i / join)) : 1;
    out[i] += bed[i] * w + (i < join ? bed[length + i] * Math.cos((Math.PI / 2) * (i / join)) : 0);
  }
  return loop.done(-36);
}

const MAKE: Record<Made, (by: By, sr: number) => Float32Array> = { keys, drums, bass, ooh, guitar, bells, dust };

export function make(name: Made, by: By, sr: number): Sample {
  const { label, beats } = SAMPLES.find((s) => s.name === name)!;
  return { name, label, beats, bpm: by.bpm, data: MAKE[name](by, sr), round: true };
}

/** A recorded or opened sound, with its ends faded so that it never clicks where it is joined. */
export function own(name: string, label: string, data: Float32Array, bpm: number, sr: number): Sample {
  const fade = Math.min(data.length >> 1, Math.round(sr * 0.005));
  for (let i = 0; i < fade; i++) {
    const w = Math.sin((Math.PI / 2) * (i / fade)) ** 2;
    data[i] *= w;
    data[data.length - 1 - i] *= w;
  }
  return { name, label, beats: (data.length / sr) * (bpm / 60), bpm, data, round: false };
}
