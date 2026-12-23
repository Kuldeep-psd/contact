import { expect, test } from 'vitest';
import { CLOSE, Gesture, OPEN, pair, palm, Steady, type Mark } from '../src/silk/gesture';

const STAGE = { width: 1920, height: 1012 };
/** A flat hand of 21 marks with its palm at (x, y), about 0.2 of the picture tall, thumb and finger tips `gap` apart for its size. */
function hand(x: number, y: number, gap: number): Mark[] {
  const marks = Array.from({ length: 21 }, () => ({ x, y }));
  // Wrist below, middle knuckle above: 0.1 apart, which is the hand's size.
  marks[0] = { x, y: y + 0.05 };
  marks[9] = { x, y: y - 0.05 };
  marks[5] = { x: x - 0.02, y: y - 0.04 };
  marks[13] = { x: x + 0.02, y: y - 0.04 };
  marks[17] = { x, y: y + 0.08 };
  marks[4] = { x: x - 0.1, y: y - 0.1 };
  marks[8] = { x: x - 0.1 + gap * 0.1, y: y - 0.1 };
  return marks;
}

test('the palm is turned as in a mirror: a hand on the right of the picture is on the left of the stage', () => {
  expect(palm(hand(0.8, 0.5, 1)).x).toBeCloseTo(0.2);
  const g = new Gesture();
  const left = g.read(hand(0.8, 0.5, 1), 0, STAGE);
  expect(left.x).toBeLessThan(STAGE.width / 2);
  expect(new Gesture().read(hand(0.2, 0.5, 1), 0, STAGE).x).toBeGreaterThan(STAGE.width / 2);
});

test('the middle of the picture is the middle of the stage, and its edges, which are hard to reach, are past the stage', () => {
  const at = (x: number, y: number) => new Gesture().read(hand(x, y, 1), 0, STAGE);
  const middle = at(0.5, 0.5);
  expect(middle.x).toBeCloseTo(STAGE.width / 2);
  expect(middle.y).toBeCloseTo(STAGE.height / 2);
  expect(at(0.97, 0.03)).toMatchObject({ x: 0, y: 0 });
  expect(at(0.03, 0.97)).toMatchObject({ x: STAGE.width, y: STAGE.height });
  // On a phone's stage, the same hand is in the same part of it.
  const phone = new Gesture().read(hand(0.3, 0.5, 1), 0, { width: 390, height: 720 });
  expect(phone.x / 390).toBeCloseTo(at(0.3, 0.5).x / STAGE.width);
});

test('a pinch closes below one gap and only opens above a wider one, so that it does not flicker', () => {
  const g = new Gesture();
  const pinched = (gap: number, t: number) => g.read(hand(0.5, 0.5, gap), t, STAGE).pinched;
  const between = (CLOSE + OPEN) / 2;
  expect(pinched(1, 0)).toBe(false);
  expect(pinched(between, 0.03)).toBe(false);
  expect(pinched(CLOSE * 0.8, 0.06)).toBe(true);
  expect(pinched(between, 0.1)).toBe(true);
  expect(pinched(CLOSE * 0.8, 0.13)).toBe(true);
  expect(pinched(OPEN * 1.1, 0.16)).toBe(false);
  expect(pinched(between, 0.2)).toBe(false);
});

test('a pinch is the same for a hand near the camera and one far from it', () => {
  const big = hand(0.5, 0.5, CLOSE * 0.8).map(({ x, y }) => ({ x: 0.5 + (x - 0.5) * 3, y: 0.5 + (y - 0.5) * 3 }));
  expect(new Gesture().read(big, 0, STAGE).pinched).toBe(true);
});

test('smoothing stills a shaking hand, yet a quick one is followed closely', () => {
  const still = new Steady();
  const shaken: number[] = [];
  for (let i = 0; i < 60; i++) shaken.push(still.next(0.5 + (i % 2 ? 0.004 : -0.004), i / 30));
  const spread = Math.max(...shaken.slice(30)) - Math.min(...shaken.slice(30));
  expect(spread).toBeLessThan(0.004);

  // Across the picture in a third of a second.
  const quick = new Steady();
  let behind = 0;
  for (let i = 0; i <= 10; i++) behind = i / 10 - quick.next(i / 10, i / 30);
  expect(behind).toBeLessThan(0.06);

  // A first sight, or one after a long gap, is taken as it is.
  expect(new Steady().next(0.7, 5)).toBe(0.7);
  expect(quick.next(0.1, 9)).toBe(0.1);
});

test('hands are followed by nearness, and a new one is new', () => {
  expect(pair([{ x: 0.2, y: 0.5 }, { x: 0.8, y: 0.5 }], [{ x: 0.75, y: 0.5 }, { x: 0.25, y: 0.5 }])).toEqual([1, 0]);
  expect(pair([{ x: 0.2, y: 0.5 }], [{ x: 0.8, y: 0.5 }, { x: 0.22, y: 0.5 }])).toEqual([-1, 0]);
  expect(pair([], [{ x: 0.5, y: 0.5 }])).toEqual([-1]);
  expect(pair([{ x: 0.5, y: 0.5 }], [])).toEqual([]);
});

test('in a picture wider than it is tall, a hand on its side pinches as an upright one does', () => {
  // The marks are parts of the picture's width and height, which are not the same length.
  const wide = 4 / 3;
  // Its gap is across the picture, so it is given in parts of the height, as its size is.
  const upright = hand(0.5, 0.5, (CLOSE * 1.1) / wide);
  const turn = ({ x, y }: Mark) => ({ x: 0.5 + (y - 0.5) / wide, y: 0.5 - (x - 0.5) * wide });
  expect(new Gesture().read(upright, 0, STAGE, wide).pinched).toBe(false);
  expect(new Gesture().read(upright.map(turn), 0, STAGE, wide).pinched).toBe(false);
  const closed = hand(0.5, 0.5, (CLOSE * 0.9) / wide);
  expect(new Gesture().read(closed, 0, STAGE, wide).pinched).toBe(true);
  expect(new Gesture().read(closed.map(turn), 0, STAGE, wide).pinched).toBe(true);
});
