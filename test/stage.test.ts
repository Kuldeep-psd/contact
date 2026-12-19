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

test('every computer and tablet has one stage whatever its window, and every phone another whichever way it is held', async () => {
  const computer = (await open(2560)).STAGE;
  expect((await open(500)).STAGE).toEqual(computer);
  expect((await open(768, { width: 768, height: 1024 }, true)).STAGE).toEqual(computer);
  const phone = (await open(360, { width: 360, height: 800 }, true)).STAGE;
  expect(phone).not.toEqual(computer);
  expect((await open(932, { width: 932, height: 430 }, true)).STAGE).toEqual(phone);
});
