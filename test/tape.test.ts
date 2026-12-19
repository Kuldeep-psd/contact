import { expect, test } from 'vitest';
import { Tape, type Taped } from '../src/synth/tape';
import { cutWav, encodeWav, HEAD } from '../src/synth/wav';

const SR = 48000;
/** Records a steady sound for this long, then ends with a fade, a quantum at a time, as the engine does. */
function record(seconds: number, fade: number) {
  const said: Taped[] = [];
  const tape = new Tape(SR, (s) => said.push(s));
  const [l, r] = [new Float32Array(128).fill(0.5), new Float32Array(128).fill(-0.25)];
  tape.hear(l, r, 128);
  tape.start(7);
  for (let i = 0; i < seconds * SR; i += 128) tape.hear(l, r, 128);
  tape.end(fade);
  for (let i = 0; i < (fade + 0.1) * SR; i += 128) tape.hear(l, r, 128);
  return said;
}
const samples = async (wav: Blob) => {
  const v = new DataView(await wav.arrayBuffer());
  expect(v.getUint32(40, true)).toBe(v.byteLength - HEAD);
  expect(v.getUint32(4, true)).toBe(v.byteLength - 8);
  return Array.from({ length: (v.byteLength - HEAD) / 3 }, (_, i) => (v.getUint16(HEAD + i * 3, true) | (v.getInt8(HEAD + i * 3 + 2) << 16)) / 8388607);
};

test('nothing is lost between blocks, and the end dies away instead of breaking off', () => {
  const said = record(1, 0.5);
  expect(said[0]).toBe(7);
  expect(said.at(-1)).toBeNull();
  expect(said.filter((s) => s === null)).toHaveLength(1);
  const all = said.flatMap((s) => (s instanceof Float32Array ? [...s] : []));
  expect(all.length / 2 / SR).toBeCloseTo(1.5, 2);
  const left = all.filter((_, i) => i % 2 === 0);
  for (let i = 0.02 * SR; i < SR; i++) expect(left[i]).toBe(0.5);
  let step = 0;
  for (let i = 1; i < left.length; i++) step = Math.max(step, Math.abs(left[i] - left[i - 1]));
  expect(step).toBeLessThan(0.005);
  expect(Math.abs(left.at(-1)!)).toBeLessThan(1e-4);
});

test('leaving the program ends it at once', () => {
  const seconds = record(0.5, 0.03).reduce<number>((n, s) => n + (s instanceof Float32Array ? s.length / 2 / SR : 0), 0);
  expect(seconds).toBeLessThan(0.54);
});

test('a trimmed recording is the same sound between its two moments, with soft edges only where it was cut', async () => {
  const sound = Float32Array.from({ length: SR * 2 }, (_, i) => 0.5 * Math.sin(i / 50) + (i % 2 ? 0.1 : -0.1));
  const file = encodeWav([sound], SR);
  const all = await samples(file);
  const cut = await samples(await cutWav(file, 0.25, 0.75, SR));
  expect(cut).toHaveLength(SR);
  for (let i = 0.02 * SR; i < SR - 0.02 * SR; i++) expect(cut[i]).toBe(all[i + SR / 2]);
  for (const i of [0, 1, SR - 2, SR - 1]) expect(Math.abs(cut[i])).toBeLessThan(0.005);
  expect(await samples(await cutWav(file, 0, 1, SR))).toEqual(all);
  expect(await samples(await cutWav(file, 0.5, 0.5, SR))).toEqual([]);
});
