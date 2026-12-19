import { mkdirSync, writeFileSync } from 'node:fs';
import { test } from 'vitest';
import type { SynthEvent } from '../src/synth/engine';
import { encodeWav } from '../src/synth/wav';
import { db, render, rms, SR } from './helpers';

const on = (t: number, id: number, pitch: number, vel: number, timbre: number, kind: 'hold' | 'pluck' | 'swell' = 'hold'): [number, SynthEvent] => [
  t, { type: 'on', id, kind, pitch, vel, timbre, x: (pitch - 30) / 60, y: 0.25 },
];
const off = (t: number, id: number): [number, SynthEvent] => [t, { type: 'off', id }];

const PHRASES: Record<string, [number, [number, SynthEvent][]]> = {
  chord: [12, [38, 50, 57, 60, 65, 67].flatMap((p, i) => [on(0.2 + i * 0.05, i + 1, p, 0.7, 0.35), off(6, i + 1)])],
  strum: [8, Array.from({ length: 22 }, (_, i) => on(0.2 + i * 0.06 + (i > 11 ? 1.4 : 0), i + 1, 50 + [0, 3, 5, 7, 10, 12, 15, 17, 19, 22, 24, 27][i % 12], 0.35 + (i % 5) * 0.1, 0.3 + i * 0.02, 'pluck'))],
  single: [7, [on(0.2, 1, 57, 0.8, 0.5), off(4, 1)]],
  bass: [6, [on(0.2, 1, 33, 0.9, 0.2), off(3, 1)]],
  top: [6, [on(0.2, 1, 86, 0.6, 0.7), off(3, 1)]],
};

// Run with `npm run render`; writes renders/*.wav for listening and prints levels and speed.
test.runIf(process.env.RENDER)('render phrases', async () => {
  mkdirSync('renders', { recursive: true });
  for (const [name, [secs, events]] of Object.entries(PHRASES)) {
    const t0 = performance.now();
    const { L, R } = render(secs, events);
    const took = (performance.now() - t0) / 1000;
    const x = new Float32Array(L.length * 2);
    for (let i = 0; i < L.length; i++) [x[2 * i], x[2 * i + 1]] = [L[i], R[i]];
    writeFileSync(`renders/${name}.wav`, Buffer.from(await encodeWav([x], SR).arrayBuffer()));
    const peak = x.reduce((a, b) => Math.max(a, Math.abs(b)), 0);
    console.log(`${name}: rms ${db(rms(x)).toFixed(1)} dB, peak ${db(peak).toFixed(1)} dB, ${((took / secs) * 100).toFixed(1)}% of real time`);
  }
}, 120000);
