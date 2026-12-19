import { SOURCES } from '../synth/instrument';
import type { Tempo } from '../tempo';
import type { Kept } from '../timeline';

/** A place beads keep falling from, in time. */
export interface Stream extends Kept {
  x: number;
  y: number;
  material: number;
  /** How many it has let go of, counting from its start. */
  count: number;
}

const MOST = SOURCES - 2;
/** Beats between one bead and the next. A tap on the mouth of a stream goes round these. */
export const PACES = [2, 1, 0.5, 4, 3];

export class Streams {
  readonly list: Stream[] = [];
  constructor(private readonly tempo: Tempo) {}

  /** Begins one on the next sixteenth, and returns the oldest if there was no room for both. */
  add(x: number, y: number, material: number, beat: number) {
    const gone = this.list.length === MOST ? this.list.shift() : undefined;
    let slot = 0;
    while (this.list.some((s) => s.slot === slot)) slot++;
    this.list.push({ slot, x, y, material, start: Math.ceil(beat * 4) / 4, beats: PACES[0], count: 0, mute: false, solo: false });
    return gone;
  }
  remove(s: Stream) {
    const at = this.list.indexOf(s);
    if (at >= 0) this.list.splice(at, 1);
  }

  /** The beat its next bead falls on. */
  next(s: Stream) {
    return s.start + s.count * s.beats;
  }
  /** Goes on to its next pace, counting from the last bead that fell. What that would have let go of by now is left out. */
  turn(s: Stream, beat: number) {
    if (s.count) Object.assign(s, { start: this.next(s) - s.beats, count: 1 });
    s.beats = PACES[(PACES.indexOf(s.beats) + 1) % PACES.length];
    while (this.next(s) < beat) s.count++;
  }
  /** Skips what should have fallen before this beat, while nobody was here to hear it. */
  skip(beat: number) {
    for (const s of this.list) {
      s.start -= Math.max(0, Math.ceil((s.start - beat) / s.beats)) * s.beats;
      s.count = Math.max(0, Math.ceil((beat - s.start) / s.beats));
    }
  }
  /** Calls back for every bead due by this time, with the stream it is from. */
  due(until: number, fall: (s: Stream, beat: number) => void) {
    for (const s of this.list)
      for (; this.tempo.timeAt(this.next(s)) <= until; s.count++) fall(s, this.next(s));
  }
}
