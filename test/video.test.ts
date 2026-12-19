import { afterAll, expect, test, vi } from 'vitest';

vi.stubGlobal('matchMedia', () => ({ matches: false }));
vi.stubGlobal('navigator', {});
const { shape } = await import('../src/video');
afterAll(() => vi.unstubAllGlobals());

test.each([[1920, 1080], [1440, 790], [1440, 900], [1280, 715], [3440, 1300], [1000, 1000], [390, 844], [844, 390], [501, 1399]])('a video from a window of %i by %i has its shape, and no more in it than 1080p', (width, height) => {
  const [w, h] = shape({ width, height });
  expect(Math.abs((w / h) * (height / width) - 1)).toBeLessThan(0.003);
  expect([w % 2, h % 2]).toEqual([0, 0]);
  expect(Math.max(w, h)).toBeLessThanOrEqual(1920);
  expect(w * h).toBeLessThanOrEqual(1920 * 1080 * 1.002);
});
