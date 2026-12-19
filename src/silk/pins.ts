import { SOURCES } from '../synth/instrument';
import type { Tempo } from '../tempo';
import type { Kept } from '../timeline';

/** A fold left pinned, with its chord. Places are parts of the screen, so that it follows the window. */
export interface Pin extends Kept {
  /** Which of the engine's chords it is, and what it is called there. */
  group: number;
  id: number;
  /** The place on the cloth, where that was when you took hold of it, and where it is pinned. */
  u: number;
  v: number;
  from: { x: number; y: number };
  to: { x: number; y: number };
  pitches: number[];
  pull: number;
  open: number;
}

const MOST = SOURCES - 2;

/** The note the breeze draws from a band: one of these, another each time round, up where it floats over the chords. */
export function blown(pitches: number[], band: number, turn: number) {
  let pitch = pitches[(band * 2 + turn * 3) % pitches.length];
  while (pitch < 65) pitch += 12;
  while (pitch > 84) pitch -= 12;
  return pitch;
}

export class Pins {
  readonly list: Pin[] = [];
  constructor(private readonly tempo: Tempo) {}

  /** Keeps one, and returns the oldest if there was no room for both. */
  add(p: Omit<Pin, 'slot' | 'mute' | 'solo' | 'start' | 'beats'>, bars: number, now: number) {
    const gone = this.list.length === MOST ? this.list.shift() : undefined;
    let slot = 0;
    while (this.list.some((q) => q.slot === slot)) slot++;
    const pin: Pin = { ...p, slot, mute: false, solo: false, start: 0, beats: 4 };
    this.list.push(pin);
    this.time(bars, now);
    return { pin, gone };
  }
  remove(p: Pin) {
    const at = this.list.indexOf(p);
    if (at >= 0) this.list.splice(at, 1);
  }

  /** How far across the breeze is, 0 to 1, round and round. */
  front(now: number, bars: number) {
    const turns = this.tempo.beatAt(now) / (bars * 4);
    return turns - Math.floor(turns);
  }
  /** Marks when the breeze reaches each pin, for the timeline. */
  time(bars: number, now: number) {
    const beats = bars * 4;
    const turn = Math.floor(this.tempo.beatAt(now) / beats) * beats;
    for (const p of this.list) Object.assign(p, { beats, start: turn + p.to.x * beats });
  }
  /** How much of a pin is heard with the breeze there: all of it as it passes, and `sway` less when it is furthest away. */
  swell(p: Pin, front: number, sway: number) {
    const near = 0.5 + 0.5 * Math.cos(2 * Math.PI * (p.to.x - front));
    return 1 - sway * (1 - near ** 1.5);
  }
}
