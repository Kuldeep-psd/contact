import { narrow } from './device';

/**
 * What every program plays on: always this size, whatever the window's. Anything that can be heard is worked out in
 * these units, so that opening the Sound panel or resizing the window only changes how it is shown.
 */
export const STAGE = narrow ? { width: 390, height: 720 } : { width: 1920, height: 1012 };
/** The part of the window it is shown in, and whether buttons lie over the bottom of it, as on a phone. */
export const view = { left: 0, top: 0, width: STAGE.width, height: STAGE.height, under: false };

/** The view hands play it in, for what is laid out by it. In a film that is not the one it is drawn in. */
export const played = { in: view };

/** Room left around it above a panel, and the least width that holds the name and the buttons at its top. */
const GAP = 12;
const HOLDS = 700;
/** The same below it on a phone, where the tabs would cover a corner of it. */
const TABS = 44;
/**
 * Where it is shown. It has the window to itself, and above an open panel it is smaller but of the same shape.
 * `taken` is the height of the panel and `head` that of the name and buttons, which go above it if it is too small for them.
 */
export function frame(width: number, height: number, taken: number, head: number) {
  if (!taken) return { left: 0, top: 0, width, height, above: false };
  const foot = width <= 700 ? TABS : GAP;
  const within = (top: number) => {
    const part = Math.max(0.1, Math.min(1 - (2 * GAP) / width, (height - taken - top - foot) / height));
    // The same on both sides, in whole pixels, so that it stays sharp.
    const left = Math.round((width * (1 - part)) / 2);
    return { left, top, width: width - 2 * left, height: Math.round(height * part) };
  };
  const inside = within(GAP);
  return inside.width < HOLDS ? { ...within(head + 8), above: true } : { ...inside, above: false };
}

/** From the window to the part of it that shows the stage. */
export const inView = (e: { clientX: number; clientY: number }) => ({ x: e.clientX - view.left, y: e.clientY - view.top });
/** From the window to the stage. */
export const at = (e: { clientX: number; clientY: number }) => {
  const { x, y } = inView(e);
  return { x: (x * STAGE.width) / view.width, y: (y * STAGE.height) / view.height };
};
/** From the stage to the part of the window that shows it. */
export const shown = (x: number, y: number) => ({ x: (x * view.width) / STAGE.width, y: (y * view.height) / STAGE.height });
/**
 * The same three for what must keep its shape: the stage as large as fits in its view, in the middle and never stretched.
 * `from` is the top left corner of the view, in the stage's units, and `scale` the pixels for each of them.
 */
export const even = {
  frame({ width, height }: { width: number; height: number } = view) {
    const scale = Math.min(width / STAGE.width, height / STAGE.height);
    return { scale, from: { x: (STAGE.width - width / scale) / 2, y: (STAGE.height - height / scale) / 2 } };
  },
  at(e: { clientX: number; clientY: number }) {
    const { scale, from } = even.frame();
    const { x, y } = inView(e);
    return { x: x / scale + from.x, y: y / scale + from.y };
  },
  shown(x: number, y: number, size: { width: number; height: number } = view) {
    const { scale, from } = even.frame(size);
    return { x: (x - from.x) * scale, y: (y - from.y) * scale };
  },
};
/** Pixels at the bottom of it that belong to buttons. */
export const below = (wide: number, tight: number) => (view.under ? tight : wide);
