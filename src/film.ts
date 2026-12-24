import { film as fine } from './asked';
import type { Program } from './program';
import { PROGRAMS } from './programs';
import { even, played, view } from './stage';
import { hear, type Sound } from './synth/synth';
import type { Noted, Take } from './take';
import { Tempo } from './tempo';

/** The other end of `video.ts`. This page is shown to nobody: it goes through a recording once more, a frame at a time, to be filmed. */
export interface Film {
  /** Its picture, which is there until control goes back to the browser. */
  canvas: HTMLCanvasElement;
  /** Where hands are, as parts of the picture, and how far each is pressed: 1 down, 0 only pointing. */
  hands: { x: number; y: number; down: boolean; since: number }[];
  /** Runs on to this many seconds into the recording, and draws it. */
  frame(seconds: number): void;
}
export type Make = (take: Take, width: number, height: number) => Film;

/** Steps of the time before it begins, in which what is not kept comes back. */
const WARM = 1 / 30;

// The keys stay with the page this is filmed for, whatever a menu does as it opens.
HTMLElement.prototype.focus = () => {};

const make: Make = ({ program: id, from, acts }, width, height) => {
  // A hair more, or a canvas that should be 3840 wide is rounded down to 3839 and all of it blurred to fit.
  const size: typeof view = { left: 0, top: 0, width: (width + 0.01) / fine, height: (height + 0.01) / fine, under: width / fine <= 700 };
  const seen = { ...from.view };
  played.in = seen;
  let now = from.clock;
  /** What the page's clock is ahead of the sound's. */
  let ahead = from.clock - from.at;
  const synth: Omit<Sound, 'send' | 'listen'> & { time: number; send(): void; listen(): () => void } = { voices: [], inside: {}, detail: undefined, probes: [], running: true, time: from.at, latency: 0, send() {}, listen: () => () => {} };
  const tempo = new Tempo().like(from.tempo);
  const { program }: { program: Program } = { program: PROGRAMS[id].make({ synth, tempo, clock: () => now, woken: () => -10, watching: () => false, touched() {}, renamed() {}, note() {} }) };
  for (const e of document.querySelectorAll<HTMLElement>('[data-for]')) e.hidden = e.dataset.for !== id;
  document.getElementById('scope')!.replaceChildren(...program.scope.parts);
  const canvas = document.querySelector<HTMLCanvasElement>(`#${id} canvas`)!;
  // These pointers are made up, so there is nothing to capture.
  canvas.setPointerCapture = () => {};

  let last = now;
  function draw(time: number) {
    synth.time = time;
    now = Math.max(now, time + ahead);
    program.draw(now - last, now);
    last = now;
  }

  synth.time = from.at - program.settles;
  now = last = synth.time + ahead;
  Object.assign(view, size);
  program.layout(size.width, size.height);
  Object.assign(program.settings, from.set.settings);
  program.changed();
  program.open(from.set.kept);
  program.keys.shift(from.shift.col, from.shift.row);
  program.wake();
  for (let time = synth.time; time < from.at; time += WARM) {
    synth.time = time;
    program.play(time + 0.15);
    draw(time);
  }

  const hands = new Map<number, Film['hands'][number]>();
  /** Which part of the picture a hand is over. Ice, Gears and Wire keep their shape, so there it is by what is under the hand: the window may have had another shape by then. */
  const part = (e: { clientX: number; clientY: number }) => {
    if (id !== 'ice' && id !== 'gears' && id !== 'wire') return { x: (e.clientX - seen.left) / seen.width, y: (e.clientY - seen.top) / seen.height };
    const on = even.at(e);
    const { x, y } = even.shown(on.x, on.y, size);
    return { x: x / size.width, y: y / size.height };
  };
  function again(a: Noted) {
    synth.time = a.at;
    now = Math.max(now, a.clock);
    ahead = a.clock - a.at;
    switch (a.do) {
      case 'report':
        hear(synth, a.with);
        return program.play(a.at + 0.15);
      case 'view':
        return void Object.assign(seen, a.with);
      case 'pointer': {
        const { type, id: pointerId, kind: pointerType, button, buttons, shift: shiftKey, pressure, x: clientX, y: clientY } = a.with;
        if (type === 'pointerleave' || ((type === 'pointerup' || type === 'pointercancel') && pointerType === 'touch')) hands.delete(pointerId);
        else hands.set(pointerId, { ...part({ clientX, clientY }), down: buttons > 0, since: a.at - from.at });
        return void canvas.dispatchEvent(new PointerEvent(type, { pointerId, pointerType, button, buttons, shiftKey, pressure, clientX, clientY, bubbles: true }));
      }
      case 'click':
        return document.querySelector<HTMLElement>(a.with)?.click();
      case 'pointerenter':
      case 'pointerleave':
        return void document.querySelector(a.with)?.dispatchEvent(new PointerEvent(a.do));
      case 'key': {
        const [name, args] = a.with;
        return (program.keys as unknown as Record<string, (...args: unknown[]) => void>)[name](...args);
      }
      case 'act':
        return program.acts?.[a.with[0]]?.(...a.with[1]);
      case 'set':
        Object.assign(program.settings, { [a.with[0]]: a.with[1] });
        return program.changed(a.with[0]);
      case 'reset':
        program.reset();
        return program.changed();
      default:
        return program[a.do]();
    }
  }

  let next = 0;
  return {
    canvas,
    get hands() {
      return [...hands.values()];
    },
    frame(seconds) {
      const time = from.at + seconds;
      // What a hand meant depends on the window it was in, and not on the size of the film.
      Object.assign(view, seen);
      for (; next < acts.length && acts[next].at <= time; next++) {
        again(acts[next]);
        Object.assign(view, seen);
      }
      Object.assign(view, size);
      draw(time);
    },
  };
};

parent.dispatchEvent(new CustomEvent<Make>('film', { detail: make }));
