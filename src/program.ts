import type { Group } from './panel';
import type { Scope } from './scope';
import type { Common } from './settings';
import type { Sound } from './synth/synth';
import type { Tempo } from './tempo';

/** What a program is given: the parts of the instrument that all of them share. */
export interface Shell {
  synth: Sound;
  tempo: Tempo;
  /** Seconds on the page's clock, which never pauses. */
  clock(): number;
  /** When a gesture last asked for sound. Until it starts, only the press that is starting it may play. */
  woken(): number;
  /** Whether the Sound panel is open. */
  watching(): boolean;
  /** A hand came down on the stage. */
  touched(): void;
  /** Settings the header or the hint speaks of have changed. */
  renamed(): void;
  /** Something of the program's own was done that is not a pointer on its stage nor a click on its buttons: `acts` can do it again, for a film. */
  note(act: string, ...args: unknown[]): void;
}

/** Notes from keys, whichever program is up. `key` names the one holding the note. */
export interface Keys {
  /** A MIDI note. */
  note(key: string, midi: number, vel: number): void;
  /** A key on the computer's keyboard, by its place there. */
  place(key: string, col: number, row: number, vel: number): void;
  /** Moves what the computer's keyboard reaches. Returns how far it now is from where it began. */
  shift(cols: number, rows: number): { col: number; row: number };
  up(key: string): void;
  shape(key: string, change: { timbre?: number; press?: number }): void;
  bend(semitones: number): void;
  setPedal(on: boolean): void;
  /** Cuts off every note that hands and keys hold, and leaves alone what plays by itself. */
  silence(): void;
  /** Lets notes go: all of them, or those whose key passes. 'pedal' is asked about too. */
  release(which?: (key: string) => boolean): void;
}

/** One thing to play, with a sound of its own. The shell runs whichever is up. */
export interface Program {
  readonly settings: Common;
  readonly defaults: Common;
  /** Where its settings are kept. */
  readonly store: string;
  // Each program has settings of its own; the panel only passes their names back.
  readonly groups: Group<any>[];
  readonly scope: Scope<any>;
  readonly keys: Keys;
  hint(): { mouse: string; touch: string };
  /** One setting changed, or with no name, any of them may have. */
  changed(which?: string): void;
  reset(): void;
  /** The sound has started, or this program has just been chosen. Says all it needs to the engine. */
  wake(): void;
  /** The window has changed, which must never be heard: see `stage.ts`. */
  layout(width: number, height: number): void;
  /** Plays what plays by itself up to `until`, on the audio clock. Runs in hidden pages too. */
  play(until: number): void;
  draw(dt: number, now: number): void;
  readout(now: number): string;
  /** Hands are gone, or must be taken to be. */
  letGo(): void;
  /** Stops dead, and stops what plays by itself. */
  stop(): void;
  /** All that was set up here, as plain data. `film` adds what only matters for going on from this very moment. */
  keep(film?: boolean): object;
  /** Puts back what `keep` gave, in place of what there is. It may come from a file, so it is checked. */
  open(kept: unknown): void;
  /** What it noted, by name, to be done again. */
  readonly acts?: Record<string, (...args: any[]) => void>;
  /** Seconds until it looks as it did, once opened: what is in the air, and what was swaying, is not kept. */
  readonly settles: number;
}
