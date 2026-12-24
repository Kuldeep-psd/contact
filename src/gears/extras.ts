import { Noise, softclip } from '../synth/effects';

/** The ready-made pack an Extra gear plays from. */
export const EXTRAS = ['Airhorn', 'Rage', 'Orchestra', 'Scratch', 'Tape stop', 'Siren', 'Glass', 'Swell', 'Ayy', 'Uhh'];
/** The note each tuned one is on, in semitones over C. They have only a root, its octaves and its fifths, so that they fit any scale. */
export const HOME: Partial<Record<string, number>> = { Airhorn: 5, Rage: 0, Orchestra: 0, 'Tape stop': 0 };
/** Those that are recordings, and where each begins in extras.flac and lasts, in seconds. The rest are made here. */
export const REAL: Partial<Record<string, [number, number]>> = {
  Airhorn: [0, 1.2], Orchestra: [1.2, 1.3], Scratch: [2.5, 0.74], Siren: [3.24, 1.96], Glass: [5.2, 0.9], Ayy: [6.1, 0.24], Uhh: [6.34, 0.54],
};

const C4 = 261.63;
const unit = (x: number) => Math.min(1, Math.max(0, x));
const ease = (x: number) => unit(x) ** 2 * (3 - 2 * unit(x));

/** A filter that can move: `band` is what is left of `x` around `f`, and `low` what is under it. */
function filter(sr: number) {
  let [a, b] = [0, 0];
  return (x: number, f: number, q: number) => {
    const g = Math.tan((Math.PI * Math.min(f, sr * 0.45)) / sr);
    const v = (g * (x - b) + a) / (1 + g * (g + 1 / q));
    const low = b + g * v;
    [a, b] = [2 * v - a, 2 * low - b];
    return { band: v / q, low };
  };
}

/** Many saws at once, each some times as fast as the note, with their edges smoothed so that they do not fold back down as hiss. */
function saws(sr: number, times: number[], noise: Noise) {
  const phases = times.map(() => noise.next() * 0.5 + 0.5);
  return (f: number) => {
    let s = 0;
    for (let i = 0; i < times.length; i++) {
      const dt = (f * times[i]) / sr;
      const p = (phases[i] = (phases[i] + dt) % 1);
      const [near, end] = [p / dt, (p - 1) / dt];
      s += 2 * p - 1 - (near < 1 ? 2 * near - near * near - 1 : end > -1 ? end * end + 2 * end + 1 : 0);
    }
    return s / Math.sqrt(times.length);
  };
}
/** Each of some notes, played by players who are not quite together, `apart` in all. */
const players = (notes: number[], count: number, apart: number) => notes.flatMap((n) => Array.from({ length: count }, (_, i) => n * (1 + apart * (i / (count - 1) - 0.5))));

/** The ones made here, a second or less each and about as loud as the recordings, on C. A recording is empty until it is loaded. Made once. */
const made = new Map<number, Float32Array[]>();
export function extras(sr: number): Float32Array[] {
  if (!made.has(sr)) made.set(sr, pack(sr));
  return [...made.get(sr)!];
}
/** One of the recordings, out of all of them end to end. */
export const recorded = (all: Float32Array, name: string, sr: number) => {
  const [from, long] = REAL[name]!;
  return all.subarray(Math.round(from * sr), Math.round((from + long) * sr));
};
function pack(sr: number): Float32Array[] {
  const noise = new Noise(91);
  const make = (seconds: number, at: (t: number) => number) => {
    const out = Float32Array.from({ length: Math.round(seconds * sr) }, (_, i) => at(i / sr) * ease((seconds - i / sr) / 0.02));
    // As loud as the rest over its loudest tenth of a second, as far as its highest peak leaves room.
    const [top, long] = [out.reduce((a, x) => Math.max(a, Math.abs(x)), 0), Math.round(sr / 10)];
    let [sum, most] = [0, 0];
    for (let i = 0; i < out.length; i++) most = Math.max(most, (sum += out[i] ** 2 - (i < long ? 0 : out[i - long] ** 2)));
    const level = Math.min(1 / top, 0.35 / Math.sqrt(most / long));
    return out.map((x) => x * level);
  };

  // A wall of saws torn up, over its own low octave.
  const wall = saws(sr, players([1, 1.5, 2], 7, 0.024), noise);
  const under = saws(sr, [0.5, 0.5015], noise);
  const mouth = filter(sr);
  const rage = make(0.8, (t) => {
    const f = C4 * (1 + 0.5 * Math.exp(-t / 0.009));
    const x = mouth(wall(f) + 0.6 * under(f), 900 + 8000 * Math.exp(-t / 0.16), 1.1).low;
    return softclip(softclip(x * 3.5) * 1.8) * ease(t / 0.003) * (0.35 + 0.65 * Math.exp(-t / 0.22)) * (t < 0.5 ? 1 : Math.exp(-(t - 0.5) / 0.08));
  });

  // The motor is switched off, and what was playing sinks to nothing.
  const playing = saws(sr, players([0.5, 1, 1.5, 2], 3, 0.01), noise);
  const head = filter(sr);
  const stop = make(0.95, (t) => {
    const speed = (1 - unit(t / 0.92)) ** 1.4;
    return softclip(head(playing(Math.max(1, C4 * speed)) + 0.12 * noise.next(), 150 + 4200 * speed, 0.8).low * 1.4) * ease(t / 0.005) * Math.min(1, speed * 6);
  });

  // A cymbal backwards: it swells and is cut off.
  const plate = [2090, 3110, 4170, 5230, 6870, 8110].map((f) => ({ f, one: filter(sr) }));
  const swell = make(0.98, (t) => {
    const x = noise.next();
    return plate.reduce((s, { f, one }) => s + one(x, f, 7).band, 0.35 * x) * Math.exp((t - 0.98) / 0.24);
  });
  const here: Record<string, Float32Array> = { Rage: rage, 'Tape stop': stop, Swell: swell };
  return EXTRAS.map((name) => here[name] ?? new Float32Array(0));
}
