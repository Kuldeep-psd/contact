import type { Arrangement } from './arrangement';
import type { view } from './stage';
import type { Synth } from './synth/synth';
import type { Taped } from './synth/tape';
import { to24, wav } from './synth/wav';
import type { FromWorklet, ProgramId } from './synth/worklet';
import type { Tempo } from './tempo';

/** One pointer on the stage, as the page was told of it. */
export interface Touched { type: string; id: number; kind: string; button: number; buttons: number; shift: boolean; pressure: number; x: number; y: number }
/** One thing that was done, or that the engine said. */
export type Act =
  | { do: 'pointer'; with: Touched }
  /** Where the stage is in the window, from then on. */
  | { do: 'view'; with: typeof view }
  /** A button, by its place on the page. */
  | { do: 'click' | 'pointerenter' | 'pointerleave'; with: string }
  | { do: 'key'; with: [name: string, args: unknown[]] }
  /** One of the program's own `acts`. */
  | { do: 'act'; with: [name: string, args: unknown[]] }
  | { do: 'set'; with: [key: string, value: unknown] }
  | { do: 'reset' | 'stop' | 'letGo' }
  | { do: 'report'; with: FromWorklet };
/** When it was, on the audio clock and on the page's. */
export type Noted = Act & { at: number; clock: number };

/** A recording: what was heard, and all that is needed to see it again. */
export interface Take {
  program: ProgramId;
  name: string;
  audio: Blob;
  sampleRate: number;
  seconds: number;
  /** The loudest of every PEAK moments. */
  peaks: Float32Array;
  /** How things stood when it began. `window` is its size, whatever of it the stage had. */
  from: { at: number; clock: number; set: Pick<Arrangement, 'settings' | 'kept' | 'stage'>; tempo: Tempo; shift: { col: number; row: number }; view: typeof view; window: { width: number; height: number } };
  acts: Noted[];
}
export const PEAK = 512;
/** Seconds the sound has to die away in once you stop. */
const FADE = 1.5;

/** Keeps the sound and everything that is done while it is on. */
export class Recorder {
  /** What there is so far, while it records. */
  peaks: number[] = [];
  private acts: Noted[] = [];
  private blocks: Uint8Array<ArrayBuffer>[] = [];
  private state: 'idle' | 'on' | 'ending' = 'idle';
  private began = 0;

  constructor(private readonly synth: Synth, private readonly clock: () => number, private readonly done: (take: Take) => void) {}

  /** Whether the tape is running, the fade at its end included. */
  get on() {
    return this.state !== 'idle';
  }
  get ending() {
    return this.state === 'ending';
  }
  get seconds() {
    return this.on ? Math.max(0, this.synth.time - this.began) : 0;
  }

  start(program: ProgramId, name: string, from: Omit<Take['from'], 'at' | 'clock'>) {
    if (this.on) return;
    const begin = { at: this.synth.time, clock: this.clock() };
    this.began = begin.at;
    const hear = (said: Taped) => {
      if (typeof said === 'number') begin.at = this.began = said;
      else if (said) {
        this.blocks.push(to24(said));
        for (let i = 0; i < said.length; i += PEAK * 2) {
          let peak = 0;
          for (let k = i; k < Math.min(said.length, i + PEAK * 2); k++) peak = Math.max(peak, Math.abs(said[k]));
          this.peaks.push(peak);
        }
      } else {
        const { acts, blocks, peaks } = this;
        const { sampleRate } = this.synth;
        this.state = 'idle';
        this.acts = [];
        this.blocks = [];
        this.peaks = [];
        const seconds = blocks.reduce((n, b) => n + b.length, 0) / 6 / sampleRate;
        this.done({ program, name, audio: wav(blocks, sampleRate), sampleRate, seconds, peaks: Float32Array.from(peaks), from: { ...from, ...begin }, acts });
      }
    };
    if (this.synth.startTake(hear)) this.state = 'on';
  }
  /** Stops it. `now` is for when its program is being left, so that nothing of the next one is heard. */
  stop(now = false) {
    if (!this.on || (this.ending && !now)) return;
    this.state = 'ending';
    this.synth.endTake(now ? 0.03 : FADE);
  }
  note(act: Act) {
    if (this.on) this.acts.push({ ...act, at: this.synth.time, clock: this.clock() });
  }
}
