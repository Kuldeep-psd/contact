import { expect, test } from 'vitest';
import { CLOSE, Gesture, LOOSE, OPEN, pair, palm, Steady, SURE, type Mark } from '../src/silk/gesture';

const STAGE = { width: 1920, height: 1012 };
/** A flat hand of 21 marks with thumb and finger tips around (x, y), `gap` apart for its size, and the palm below them. */
function hand(x: number, y: number, gap: number): Mark[] {
  const marks = Array.from({ length: 21 }, () => ({ x, y: y + 0.1 }));
  // From the wrist to the middle knuckle is 0.1, which is the hand's size.
  marks[0] = { x, y: y + 0.2 };
  marks[5] = { x: x - 0.025, y: y + 0.1 };
  marks[17] = { x: x + 0.025, y: y + 0.1 };
  marks[4] = { x: x - gap * 0.05, y };
  marks[8] = { x: x + gap * 0.05, y };
  return marks;
}

/** Whether a hand seen open pinches when it then looks like this, and stays so. */
function pinches(marks: Mark[], wide = 1, first = hand(0.5, 0.5, 1)) {
  const g = new Gesture();
  g.read(first, 0, STAGE, wide);
  g.read(marks, 0.03, STAGE, wide);
  return g.read(marks, 0.03 + SURE, STAGE, wide).pinched;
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
  // The hand is below its fingers, so what they reach is a little above the middle.
  const middle = at(0.5, 0.43);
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
  expect(pinched(CLOSE * 0.8, 0.06)).toBe(false);
  expect(pinched(CLOSE * 0.8, 0.07 + SURE)).toBe(true);
  expect(pinched(between, 0.2)).toBe(true);
  expect(pinched(OPEN * 1.1, 0.23)).toBe(true);
  expect(pinched(OPEN * 1.1, 0.24 + LOOSE)).toBe(false);
  expect(pinched(between, 0.3 + LOOSE)).toBe(false);
});

test('what only looks like a pinch is not one', () => {
  const closed = hand(0.5, 0.5, 0);
  expect(pinches(closed)).toBe(true);
  // A hand that comes into view already closed.
  expect(pinches(closed, 1, closed)).toBe(false);
  // The thumb in front of the finger, and not on it.
  expect(pinches(closed.map((m, i) => ({ ...m, z: i === 4 ? -0.08 : 0 })))).toBe(false);
  // A fist: the tips are together, but folded back to the palm.
  expect(pinches(closed.map((m, i) => (i === 4 || i === 8 ? { x: 0.5, y: 0.64 } : m)))).toBe(false);
  // A single picture of one.
  const g = new Gesture();
  g.read(hand(0.5, 0.5, 1), 0, STAGE);
  expect(g.read(closed, 0.03, STAGE).pinched).toBe(false);
  expect(g.read(hand(0.5, 0.5, 1), 0.06, STAGE).pinched).toBe(false);
  expect(g.read(closed, 0.12, STAGE).pinched).toBe(false);
});

test('one blurred picture does not drop the silk, and fingers that open leave it where it was', () => {
  const g = new Gesture();
  g.read(hand(0.5, 0.5, 1), 0, STAGE);
  g.read(hand(0.5, 0.5, 0), 0.03, STAGE);
  const was = g.read(hand(0.5, 0.5, 0), 0.1, STAGE);
  expect(was.pinched).toBe(true);
  expect(g.read(hand(0.4, 0.5, OPEN * 2), 0.13, STAGE)).toEqual(was);
  expect(g.read(hand(0.4, 0.5, 0), 0.16, STAGE).pinched).toBe(true);
  expect(g.read(hand(0.4, 0.5, 0), 0.4, STAGE).x).toBeGreaterThan(was.x);
});

test('it is the fingers that are followed, not the palm', () => {
  const tilted = hand(0.5, 0.43, 0).map((m, i) => (i === 4 || i === 8 ? { x: 0.4, y: 0.43 } : m));
  expect(new Gesture().read(tilted, 0, STAGE).x).toBeGreaterThan(new Gesture().read(hand(0.5, 0.43, 0), 0, STAGE).x);
});

test('a pinch is the same for a hand near the camera and one far from it', () => {
  const big = hand(0.5, 0.5, CLOSE * 0.8).map(({ x, y }) => ({ x: 0.5 + (x - 0.5) * 3, y: 0.5 + (y - 0.5) * 3 }));
  expect(pinches(big)).toBe(true);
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
  expect(pinches(upright, wide)).toBe(false);
  expect(pinches(upright.map(turn), wide)).toBe(false);
  const closed = hand(0.5, 0.5, (CLOSE * 0.9) / wide);
  expect(pinches(closed, wide)).toBe(true);
  expect(pinches(closed.map(turn), wide)).toBe(true);
});

test('fingers that hold something go on past the stage, and a swinging hand that seems to open holds on', () => {
  const g = new Gesture();
  g.read(hand(0.5, 0.5, 1), 0, STAGE);
  g.read(hand(0.5, 0.5, 0), 0.03, STAGE);
  g.read(hand(0.5, 0.5, 0), 0.03 + SURE, STAGE);
  let last = { x: 0, y: 0, pinched: false };
  // Across the picture in half a second, looking half open all the way.
  for (let i = 0; i <= 15; i++) last = g.read(hand(0.5 - i * 0.03, 0.5, i > 3 ? OPEN * 1.2 : 0), 0.12 + i / 30, STAGE);
  expect(last.pinched).toBe(true);
  expect(last.x).toBeGreaterThan(STAGE.width);
  // Still again, it is let go.
  for (let i = 0; i < 20; i++) last = g.read(hand(0.05, 0.5, OPEN * 1.2), 0.65 + i / 30, STAGE);
  expect(last.pinched).toBe(false);
});

test('with only six pictures a second it still takes hold, and one bad picture still does not drop it', () => {
  const g = new Gesture();
  const looks = [1, 1, 0, CLOSE * 1.4, CLOSE * 1.4, OPEN * 2, CLOSE * 1.4, CLOSE * 1.4, 1, 1];
  const held = looks.map((gap, i) => g.read(hand(0.5 - i * 0.02, 0.5, gap), i / 6, STAGE).pinched);
  expect(held).toEqual([false, false, false, true, true, true, true, true, true, false]);
});
