import { afterEach, expect, test, vi } from 'vitest';

const open = async (innerWidth: number, screen = { width: 1920, height: 1080 }, coarse = false) => {
  vi.resetModules();
  vi.stubGlobal('innerWidth', innerWidth);
  vi.stubGlobal('screen', screen);
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: coarse && query.includes('coarse') }));
  return import('../src/stage');
};
afterEach(() => vi.unstubAllGlobals());

test.each([[1440, 810], [1440, 520], [900, 1000], [2560, 1300]])('in a window of %i by %i, the same place on the stage is under the same thing', async (width, height) => {
  const { at, shown, STAGE, view } = await open(width);
  const size = { ...STAGE };
  Object.assign(view, { width, height });
  expect(STAGE).toEqual(size);
  expect(shown(STAGE.width, STAGE.height)).toEqual({ x: width, y: height });
  const { x, y } = shown(333, 222);
  expect(at({ clientX: x, clientY: y }).x).toBeCloseTo(333, 6);
  expect(at({ clientX: x, clientY: y }).y).toBeCloseTo(222, 6);
});

test.each([[1440, 790, 290], [1920, 1012, 290], [1024, 768, 290], [390, 844, 388], [844, 390, 195]])('in a window of %i by %i, a panel makes the stage smaller and leaves its shape', async (width, height, taken) => {
  const { at, frame, STAGE, view } = await open(width);
  expect(frame(width, height, 0, 58)).toMatchObject({ left: 0, top: 0, width, height });
  const { above, ...place } = frame(width, height, taken, 58);
  expect(Math.abs((place.width / place.height) * (height / width) - 1)).toBeLessThan(0.01);
  expect(place.left * 2 + place.width).toBe(width);
  expect(place.top).toBeGreaterThanOrEqual(above ? 58 : 12);
  expect(place.top + place.height).toBeLessThanOrEqual(height - taken - 11);
  Object.assign(view, place);
  const { x, y } = at({ clientX: place.left + place.width / 2, clientY: place.top + place.height / 2 });
  expect([x, y]).toEqual([STAGE.width / 2, STAGE.height / 2]);
});

test.each([[1920, 1012], [1440, 520], [820, 1106], [720, 900], [2560, 1080]])('in a window of %i by %i, what must keep its shape does, all of it is in view, and a touch lands on it', async (width, height) => {
  const { even, STAGE, view } = await open(width);
  Object.assign(view, { left: 40, top: 12, width, height });
  const [a, b] = [even.shown(0, 0), even.shown(STAGE.width, STAGE.height)];
  expect((b.x - a.x) / (b.y - a.y)).toBeCloseTo(STAGE.width / STAGE.height, 6);
  for (const n of [a.x, a.y, width - b.x, height - b.y]) expect(n).toBeGreaterThan(-1e-6);
  expect(a.x + b.x).toBeCloseTo(width, 6);
  expect(a.y + b.y).toBeCloseTo(height, 6);
  expect(Math.min(a.x, a.y)).toBeCloseTo(0, 6);
  const { x, y } = even.shown(333, 222);
  const back = even.at({ clientX: x + 40, clientY: y + 12 });
  expect([back.x, back.y].map((n) => +n.toFixed(6))).toEqual([333, 222]);
  // And the same thing can be found in a picture of another shape.
  const there = even.shown(back.x, back.y, { width: 1180, height: 820 });
  Object.assign(view, { left: 0, top: 0, width: 1180, height: 820 });
  expect(there).toEqual(even.shown(back.x, back.y));
});

test('every computer and tablet has one stage whatever its window, and every phone another whichever way it is held', async () => {
  const computer = (await open(2560)).STAGE;
  expect((await open(500)).STAGE).toEqual(computer);
  expect((await open(768, { width: 768, height: 1024 }, true)).STAGE).toEqual(computer);
  const phone = (await open(360, { width: 360, height: 800 }, true)).STAGE;
  expect(phone).not.toEqual(computer);
  expect((await open(932, { width: 932, height: 430 }, true)).STAGE).toEqual(phone);
});
