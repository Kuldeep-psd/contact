import { Note, Scale } from 'tonal';

export interface TuningOptions {
  key: string;
  scale: string;
  octave: number;
  temperament: 'equal' | 'just';
}

/** Cents added to each step above the key note for pure (5-limit) intervals. */
const JUST = [0, 11.73, 3.91, 15.64, -13.69, -1.96, -9.78, 1.96, 13.69, -15.64, 17.6, -11.73];
const HIGHEST = 108;

/** A scale as a ladder of notes going up from the key note. */
export class Tuning {
  /** Scale notes per octave. */
  readonly size: number;
  private readonly names: string[];
  private readonly tonic: number;
  private readonly flats: boolean;
  private readonly base: number;

  constructor(private readonly by: TuningOptions) {
    this.names = Scale.get(`${by.key} ${by.scale}`).notes;
    if (!this.names.length) throw new Error(`Unknown scale: ${by.key} ${by.scale}`);
    this.size = this.names.length;
    this.flats = !this.names.some((n) => n.includes('#'));
    this.tonic = Note.chroma(by.key)!;
    this.base = 12 * (by.octave + 1) + this.tonic;
  }

  /** One rung. Notes above the top of a piano fold back down an octave instead of turning to whistles. */
  note(i: number) {
    for (;;) {
      const pitch = this.base + ((Note.chroma(this.names[i % this.size])! - this.tonic + 12) % 12) + 12 * Math.floor(i / this.size);
      if (pitch <= HIGHEST) return { pitch: this.tune(pitch), name: this.names[i % this.size], tonic: i % this.size === 0 };
      i -= this.size;
    }
  }

  /** A MIDI note in this temperament. */
  tune(midi: number) {
    return this.by.temperament === 'just' ? midi + JUST[(((Math.round(midi) - this.tonic) % 12) + 12) % 12] / 100 : midi;
  }

  /** Note name with octave, and how far off it the pitch is in cents. */
  describe(pitch: number) {
    const near = Math.round(pitch);
    return { name: this.flats ? Note.fromMidi(near) : Note.fromMidiSharps(near), cents: Math.round((pitch - this.tune(near)) * 100) };
  }

  /** The same, as one line for the header. */
  spell(pitch: number) {
    const { name, cents } = this.describe(pitch);
    return `${name}${Math.abs(cents) > 1 ? ` ${cents > 0 ? '+' : '−'}${Math.abs(cents)}` : ''}`;
  }
}
