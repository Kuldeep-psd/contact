/** You, then whatever plays by itself: in the grass, the wind and eight trails. */
export const SOURCES = 10;
/** The parts a program's sound is shown in. A program may use fewer. */
export const LAYERS = 5;

/** One sounding note, as the page is told about it. */
export interface Sounder {
  active: boolean;
  /** New for every note begun, so that the page can tell one from the next. */
  id: number;
  x: number;
  y: number;
  level: number;
  /** Who played it: 0 is you. */
  source: number;
  pitch: number;
}

/** The sound of one program. It runs on the audio thread, and the page talks to it only through events. */
export interface Instrument<E> {
  time: number;
  readonly voices: readonly Sounder[];
  /** What it is doing right now, in numbers for display. */
  readonly inside: object;
  /** Anything else the picture needs, sent along with every report. */
  readonly detail?: Float32Array;
  send(e: E): void;
  /**
   * `layers`, if given, receives up to LAYERS parts of the sound on their own, in mono, which add up to the mix.
   * After those, one for each of the SOURCES: its own notes, before any space they share.
   */
  process(outL: Float32Array, outR: Float32Array, layers?: Float32Array[]): void;
}
