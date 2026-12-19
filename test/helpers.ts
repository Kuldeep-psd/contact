import { readFileSync } from 'node:fs';
import { Engine, type Params, type SynthEvent } from '../src/synth/engine';

export const SR = 48000;
export const REVERB = readFileSync('src/synth/reverb.wasm');

/** Renders seconds of audio, sending each event at its time. */
export function render(seconds: number, events: [number, SynthEvent][], params: Partial<Params> = {}, polyphony = 16) {
  const e = new Engine(SR, REVERB, polyphony);
  e.send({ type: 'params', values: params });
  const n = Math.floor((seconds * SR) / 128) * 128;
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const todo = [...events].sort((a, b) => a[0] - b[0]);
  for (let i = 0; i < n; i += 128) {
    while (todo.length && todo[0][0] * SR <= i) e.send(todo.shift()![1]);
    e.process(L.subarray(i, i + 128), R.subarray(i, i + 128));
  }
  return { L, R, e };
}

export const rms = (x: Float32Array, from = 0, to = x.length) => {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i] * x[i];
  return Math.sqrt(s / (to - from));
};
export const db = (x: number) => 20 * Math.log10(x + 1e-12);

/** Windowed magnitude at one frequency. */
export function mag(x: Float32Array, from: number, len: number, hz: number) {
  let re = 0;
  let im = 0;
  for (let i = 0; i < len; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / len);
    const a = (2 * Math.PI * hz * i) / SR;
    re += x[from + i] * w * Math.cos(a);
    im += x[from + i] * w * Math.sin(a);
  }
  return (4 * Math.hypot(re, im)) / len;
}
