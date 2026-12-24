import { Noise, softclip } from '../synth/effects';

/** The ready-made pack an Extra gear plays from: what each is called, and which are tuned to the key. */
export const EXTRAS = ['Airhorn', 'Rage', 'Orchestra', 'Scratch', 'Tape stop', 'Siren', 'Glass', 'Swell'];
export const TUNED = ['Airhorn', 'Rage', 'Orchestra', 'Tape stop', 'Siren'];

const TAU = 2 * Math.PI;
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

/** The whole pack, two seconds or less each, about as loud as one another. The tuned ones are in C, of its octaves and fifths alone, so that they fit any scale. Made once. */
const made = new Map<number, Float32Array[]>();
export function extras(sr: number): Float32Array[] {
  if (!made.has(sr)) made.set(sr, pack(sr));
  return made.get(sr)!;
}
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

  // Three cheap horns on one can of air, blown far too hard through their bells.
  const blown = saws(sr, players([1, 1.5, 2], 3, 0.016), noise);
  const bells = [filter(sr), filter(sr), filter(sr)];
  const airhorn = make(0.85, (t) => {
    const air = ease(t / 0.018) * (t < 0.55 ? 1 : Math.exp(-(t - 0.55) / 0.07));
    const x = softclip(blown(C4 * 1.5 * (1 - 0.12 * Math.exp(-t / 0.02) - 0.06 * ease((t - 0.55) / 0.25))) * 2.5 + 0.2 * noise.next());
    return softclip((bells[0](x, 950, 1.4).band + bells[1](x, 2300, 2).band + 0.6 * bells[2](x, 3900, 2).band) * 2.2) * air;
  });

  // A wall of saws torn up, over its own low octave.
  const wall = saws(sr, players([1, 1.5, 2], 7, 0.024), noise);
  const under = saws(sr, [0.5, 0.5015], noise);
  const mouth = filter(sr);
  const rage = make(0.8, (t) => {
    const f = C4 * (1 + 0.5 * Math.exp(-t / 0.009));
    const x = mouth(wall(f) + 0.6 * under(f), 900 + 8000 * Math.exp(-t / 0.16), 1.1).low;
    return softclip(softclip(x * 3.5) * 1.8) * ease(t / 0.003) * (0.35 + 0.65 * Math.exp(-t / 0.22)) * (t < 0.5 ? 1 : Math.exp(-(t - 0.5) / 0.08));
  });

  // Everybody at once, from the basses to the piccolo, and the drum under them, as an early sampler had it.
  const strings = saws(sr, players([0.25, 0.5, 1, 1.5, 2, 3, 4], 4, 0.014), noise);
  const [hall, bow] = [filter(sr), filter(sr)];
  let drum = 0;
  let last = 0;
  let step = 0;
  const orchestra = make(0.95, (t) => {
    drum += (65.4 * (1 + 0.6 * Math.exp(-t / 0.03))) / sr;
    const x = hall(strings(C4 * (1 - 0.015 * Math.exp(-t / 0.05))), 1500 + 6000 * Math.exp(-t / 0.13), 0.8).low + 0.35 * bow(noise.next(), 2600, 0.8).band * Math.exp(-t / 0.05);
    const s = softclip((x * (0.25 + 0.75 * Math.exp(-t / 0.2)) + 0.9 * Math.sin(TAU * drum) * Math.exp(-t / 0.16)) * 1.5) * ease(t / 0.006) * Math.exp(-t / 0.42);
    step += 22050 / sr;
    if (step >= 1) [step, last] = [step - 1, Math.round(s * 200) / 200];
    return last;
  });

  // A record under a hand: what is on it is pushed on, pulled back, and let go of.
  const voice = saws(sr, players([0.75, 1], 3, 0.02), noise);
  const lips = [filter(sr), filter(sr), filter(sr)];
  const said = make(0.5, (t) => {
    const x = voice(C4 * 0.8) + 0.5 * noise.next();
    return softclip((lips[0](x, 760, 6).band + 0.8 * lips[1](x, 1250, 8).band + 0.5 * lips[2](x, 2700, 8).band) * 3) * ease(t / 0.03);
  });
  const on = (x: number) => {
    const at = x * sr;
    const i = Math.max(0, Math.min(said.length - 2, Math.floor(at)));
    return said[i] + (said[i + 1] - said[i]) * (at - i);
  };
  const moves = [[0, 0.03], [0.075, 0.2], [0.13, 0.07], [0.17, 0.16], [0.21, 0.07], [0.3, 0.3], [0.42, 0.05]];
  const hand = (t: number) => {
    const i = Math.max(1, moves.findIndex(([at]) => t <= at));
    const [[from, x], [to, y]] = [moves[i - 1], moves[i]];
    return x + (y - x) * ease((t - from) / (to - from));
  };
  const groove = filter(sr);
  const scratch = make(0.42, (t) => {
    const speed = Math.abs(hand(Math.min(0.42, t + 5e-4)) - hand(Math.max(0, t - 5e-4))) / 1e-3;
    // The other hand shuts the fader as the record turns round.
    return softclip((on(hand(t)) + 0.45 * groove(noise.next(), 400 + 1500 * speed, 1.5).band) * 1.4) * unit(speed * 1.6 - 0.15);
  });

  // The motor is switched off, and what was playing sinks to nothing.
  const playing = saws(sr, players([0.5, 1, 1.5, 2], 3, 0.01), noise);
  const head = filter(sr);
  const stop = make(0.95, (t) => {
    const speed = (1 - unit(t / 0.92)) ** 1.4;
    return softclip(head(playing(Math.max(1, C4 * speed)) + 0.12 * noise.next(), 150 + 4200 * speed, 0.8).low * 1.4) * ease(t / 0.005) * Math.min(1, speed * 6);
  });

  // A police siren: a loud horn on a car roof that wails up an octave and sinks again, twice, and the street answering.
  const horn = saws(sr, [1, 1.003], noise);
  const [roof, throat] = [filter(sr), filter(sr)];
  const street = new Float32Array(Math.round(0.19 * sr));
  let corner = 0;
  const siren = make(1.9, (t) => {
    const u = (t / 0.9) % 1;
    const up = u < 0.42 ? 1 - (1 - u / 0.42) ** 2.2 : 1 - ease((u - 0.42) / 0.58);
    const x = softclip(horn(2 * C4 * 2 ** up) * 3) * ease(t / 0.03) * ease((1.65 - t) / 0.25);
    const s = softclip((roof(x, 1150, 1.3).band + 0.8 * throat(x, 2500, 1.6).band) * 1.8);
    const back = street[corner];
    street[corner] = s + 0.4 * back;
    corner = (corner + 1) % street.length;
    return s + 0.3 * back;
  });
  // A pane breaking, and its pieces landing.
  const any = () => noise.next() * 0.5 + 0.5;
  const shards = Array.from({ length: 34 }, (_, i) => ({ f: 1900 + 7000 * any() ** 1.4, at: i < 12 ? 0.004 * any() : 0.04 + 0.4 * any(), last: 0.015 + 0.07 * any(), force: i < 12 ? 0.2 : 0.16 }));
  const pane = filter(sr);
  const glass = make(0.7, (t) => softclip(shards.reduce((s, { f, at, last, force }) => (t < at ? s : s + force * Math.sin(TAU * f * (t - at)) * Math.exp(-(t - at) / last)), 1.6 * pane(noise.next(), 4200, 0.7).band * (Math.exp(-t / 0.02) + 0.12 * Math.exp(-t / 0.15))) * 1.5));
  // A cymbal backwards: it swells and is cut off.
  const plate = [2090, 3110, 4170, 5230, 6870, 8110].map((f) => ({ f, one: filter(sr) }));
  const swell = make(0.98, (t) => {
    const x = noise.next();
    return plate.reduce((s, { f, one }) => s + one(x, f, 7).band, 0.35 * x) * Math.exp((t - 0.98) / 0.24);
  });
  return [airhorn, rage, orchestra, scratch, stop, siren, glass, swell];
}
