import { expect, test } from 'vitest';
import { gauge, Pond, type Floe } from '../src/ice/pond';
import { Tuning } from '../src/tuning';

const SCREENS: [string, number, number, number][] = [['a phone', 375, 812, 9], ['a desktop', 1440, 900, 14], ['a short window', 1200, 480, 14], ['a small phone on its side', 667, 375, 9]];
const make = (w: number, h: number, count: number) => {
  const pond = new Pond();
  pond.resize(w, h, 64, h - 60);
  pond.fill(count);
  return pond;
};
/** The outline, as points on the screen. */
const outline = (f: Floe) =>
  Array.from({ length: 72 }, (_, k) => {
    const a = (k / 72) * Math.PI * 2;
    const far = f.r / gauge(f, Math.cos(a), Math.sin(a));
    return [f.x + far * Math.cos(a + f.turn), f.y + far * Math.sin(a + f.turn)];
  });

test.each(SCREENS)('on %s the sheets start apart, on the water, from low at the bottom to high at the top', (_, w, h, count) => {
  const pond = make(w, h, count);
  for (const [i, f] of pond.floes.entries()) {
    for (const [x, y] of outline(f)) {
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(w);
      expect(y).toBeGreaterThan(62);
      expect(y).toBeLessThan(h - 58);
      // A point on one sheet's outline is on no other sheet.
      for (const [j, g] of pond.floes.entries()) if (j !== i) expect(gauge(g, ((x - g.x) * Math.cos(g.turn) + (y - g.y) * Math.sin(g.turn)) / g.r, ((y - g.y) * Math.cos(g.turn) - (x - g.x) * Math.sin(g.turn)) / g.r)).toBeGreaterThan(0.97);
    }
    if (i) expect(f.r).toBeLessThan(pond.floes[i - 1].r);
    expect(pond.at(f.x, f.y)?.i).toBe(i);
  }
  expect(pond.floes[0].y).toBeGreaterThan(pond.floes.at(-1)!.y);
});

test('a pushed sheet moves ahead of the finger, rings the one it meets once, and stays where it was put', () => {
  const pond = make(1440, 900, 14);
  const bumps: number[][] = [];
  pond.onBump = (a, b, speed) => bumps.push([a, b, speed]);
  const f = pond.floes[5];
  const from = { x: f.x, y: f.y };
  // Ten finger widths a second, towards its neighbour.
  const to = pond.floes[6];
  const d = Math.hypot(to.x - f.x, to.y - f.y);
  const [ux, uy] = [(to.x - f.x) / d, (to.y - f.y) / d];
  const finger = { x: f.x - ux * f.r * 1.5, y: f.y - uy * f.r * 1.5, r: 20, vx: ux * 400, vy: uy * 400 };
  for (let i = 0; i < 60; i++) {
    finger.x += finger.vx / 60;
    finger.y += finger.vy / 60;
    pond.step(1 / 60, [finger], 0);
  }
  expect(bumps.some(([a, b]) => a === 5 && b === 6)).toBe(true);
  expect(bumps.length).toBeLessThan(30);
  for (let i = 0; i < 600; i++) pond.step(1 / 60, [], 0);
  expect(Math.hypot(f.x - from.x, f.y - from.y)).toBeGreaterThan(40);
  expect(Math.hypot(f.vx, f.vy)).toBeLessThan(1);
  pond.tidy();
  expect(Math.hypot(f.x - from.x, f.y - from.y)).toBeLessThan(60);
});

test('left alone, sheets wander a little for ever without ringing each other or drifting off', () => {
  const pond = make(375, 812, 9);
  let bumps = 0;
  pond.onBump = () => bumps++;
  const from = pond.floes.map(({ x, y }) => ({ x, y }));
  let far = 0;
  for (let i = 0; i < 60 * 600; i++) {
    pond.step(1 / 60, [], 10);
    pond.floes.forEach((f, k) => (far = Math.max(far, Math.hypot(f.x - from[k].x, f.y - from[k].y))));
  }
  expect(bumps).toBe(0);
  expect(far).toBeGreaterThan(5);
  expect(far).toBeLessThan(60);
});

test('the notes of a scale go up, and fold down rather than leave the piano', () => {
  const t = new Tuning({ key: 'D', scale: 'minor pentatonic', octave: 2, temperament: 'equal' });
  expect([0, 1, 2, 3, 4, 5].map((i) => t.note(i).pitch)).toEqual([38, 41, 43, 45, 48, 50]);
  expect(t.note(5)).toMatchObject({ name: 'D', tonic: true });
  expect(t.note(60).pitch).toBeLessThanOrEqual(108);
});

test.each(SCREENS)('on %s an arrangement survives opening and closing the Sound panel', (_, w, h, count) => {
  const pond = make(w, h, count);
  const [a, b] = [pond.floes[count - 1], pond.floes[count - 2]];
  [a.homeX, a.homeY, b.homeX, b.homeY] = [a.x, a.y, b.x, b.y] = [b.x, b.y, a.x, a.y];
  const before = pond.floes.map((f) => [f.x, f.y]);
  pond.resize(w, h - 190, 64, h - 250);
  for (let i = 0; i < 60; i++) pond.step(1 / 60, [], 4);
  expect(Math.max(...pond.floes.map((f) => f.y))).toBeLessThan(h - 250);
  pond.resize(w, h, 64, h - 60);
  pond.floes.forEach((f, i) => expect(Math.hypot(f.x - before[i][0], f.y - before[i][1])).toBeLessThan(1));
});
