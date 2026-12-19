import { expect, test } from 'vitest';
import { SPECKS, Water } from '../src/ink/water';

function dish() {
  return new Water(1440, 810, 112);
}
const run = (w: Water, seconds: number, drift = 0) => {
  for (let i = 0; i < seconds * 60; i++) w.move(1 / 60, drift);
};
/** Round and round the middle. */
function stir(w: Water, seconds: number, turns = 1, far = 0.2) {
  for (let i = 0; i < seconds * 60; i++) {
    const a = (i / 60) * turns * 2 * Math.PI;
    const s = turns * 2 * Math.PI * far;
    w.stir(0.5 + far * Math.cos(a), 0.5 + far * Math.sin(a), -s * Math.sin(a), s * Math.cos(a), 1 / 60);
    w.move(1 / 60, 0);
  }
}

test('a drop spreads out, keeps its place, and then the water is still', () => {
  const w = dish();
  w.pour(0, 0.3, 0.4, 0.4);
  w.well(0.3, 0.4, 1);
  const before = w.lie(0);
  run(w, 0.3);
  expect(w.lie(0).flow).toBeGreaterThan(0.05);
  run(w, 14);
  const after = w.lie(0);
  expect(after.spread).toBeGreaterThan(before.spread);
  expect(Math.hypot(after.x - 0.3, 1 - after.high - 0.4)).toBeLessThan(0.03);
  expect(after.flow).toBeLessThan(0.02);
  expect(after.amount).toBe(before.amount);
});

test('a clear drop makes a hole in the ink', () => {
  const w = dish();
  w.pour(0, 0.5, 0.5, 1, 6);
  const inside = () => Array.from(w.inks[0].x).filter((x, i) => Math.hypot(x - w.width / 2, w.inks[0].y[i] - w.height / 2) < 2.5).length;
  const before = inside();
  w.well(0.5, 0.5, 1);
  run(w, 2);
  expect(inside()).toBeLessThan(before * 0.35);
});

test('stirring makes it rough, mixes two inks, and it is smooth again after', () => {
  const w = dish();
  w.pour(0, 0.35, 0.5, 0.5);
  w.pour(1, 0.65, 0.5, 0.5);
  run(w, 0.1);
  w.sort();
  expect(w.mixed(0, 1)).toBeLessThan(0.02);
  expect(w.mixed(0, 0)).toBeCloseTo(1, 4);
  stir(w, 6);
  expect(w.lie(0).flow).toBeGreaterThan(0.4);
  w.sort();
  expect(w.mixed(0, 1)).toBeGreaterThan(0.3);
  run(w, 14);
  expect(w.lie(0).flow).toBeLessThan(0.05);
}, 20000);

test('faster stirring is rougher', () => {
  const rough = (turns: number) => {
    const w = dish();
    w.pour(0, 0.5, 0.35, 0.5);
    stir(w, 2, turns);
    return w.lie(0).flow;
  };
  expect(rough(1.5)).toBeGreaterThan(rough(0.3) + 0.15);
}, 20000);

test('stirred as hard as can be, water stays finite, level and in its dish', () => {
  const w = dish();
  for (let k = 0; k < 8; k++) w.pour(k, 0.1 + k * 0.1, 0.5, 1);
  for (let i = 0; i < 900; i++) {
    w.stir(0.5 + 0.49 * Math.sin(i * 0.9), 0.5 + 0.49 * Math.cos(i * 1.3), 40 * Math.cos(i), -40 * Math.sin(i * 2), 1 / 60);
    if (i % 5 === 0) w.well(Math.abs(Math.sin(i)), Math.abs(Math.cos(i)), 1);
    w.move(1 / 60, 1);
  }
  let most = 0;
  for (const v of w.flow) most = Math.max(most, Math.abs(v));
  expect(most).toBeLessThan(400);
  for (const { x, y, count } of w.inks) {
    expect(count).toBe(SPECKS);
    for (let i = 0; i < count; i++) expect(x[i] >= 0 && x[i] <= w.width && y[i] >= 0 && y[i] <= w.height).toBe(true);
  }
}, 20000);
