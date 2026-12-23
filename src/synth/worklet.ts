import type { BeadsEvent } from '../beads/events';
import { BeadsEngine } from '../beads/engine';
import type { GearsEvent } from '../gears/events';
import { GearsEngine } from '../gears/engine';
import type { IceEvent } from '../ice/events';
import { IceEngine } from '../ice/engine';
import type { InkEvent } from '../ink/events';
import { InkEngine } from '../ink/engine';
import type { SilkEvent } from '../silk/events';
import { SilkEngine } from '../silk/engine';
import { TapeEngine } from '../tape/engine';
import type { TapeEvent } from '../tape/events';
import type { WireEvent } from '../wire/events';
import { WireEngine } from '../wire/engine';
import { Engine, type SynthEvent } from './engine';
import { LAYERS, SOURCES, type Instrument } from './instrument';
import { Tape } from './tape';

declare const sampleRate: number;
declare const currentTime: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, ctor: new (o: any) => AudioWorkletProcessor): void;

export type ProgramId = 'grass' | 'ice' | 'silk' | 'beads' | 'ink' | 'gears' | 'tape' | 'wire';
export type AnyEvent = SynthEvent | IceEvent | SilkEvent | BeadsEvent | InkEvent | GearsEvent | TapeEvent | WireEvent;
interface Options {
  program: ProgramId;
  reverb: ArrayBuffer;
  polyphony: number;
}
export interface ToWorklet { events: AnyEvent[] }
/**
 * voices: id, x, y, level, source and pitch for each sounding voice.
 * peaks: the loudest moment since the last report of the whole, its layers, then each source.
 * detail: whatever else that program's picture needs.
 */
export interface FromWorklet { time: number; voices: Float32Array; peaks: Float32Array; inside: object; detail?: Float32Array }

const REPORT_EVERY = 12;

class ProgramProcessor extends AudioWorkletProcessor {
  private readonly engine: Instrument<AnyEvent>;
  private ticks = 0;
  private readonly layers = Array.from({ length: LAYERS + SOURCES }, () => new Float32Array(128));
  private peaks = new Float32Array(1 + LAYERS + SOURCES);

  constructor({ processorOptions }: { processorOptions: Options }) {
    super();
    const { program, reverb, polyphony } = processorOptions;
    this.engine = (program === 'ice' ? new IceEngine(sampleRate, reverb) : program === 'silk' ? new SilkEngine(sampleRate, reverb) : program === 'beads' ? new BeadsEngine(sampleRate, reverb) : program === 'ink' ? new InkEngine(sampleRate, reverb) : program === 'gears' ? new GearsEngine(sampleRate, reverb) : program === 'wire' ? new WireEngine(sampleRate, reverb) : program === 'tape' ? new TapeEngine(sampleRate, reverb) : new Engine(sampleRate, reverb, polyphony)) as Instrument<AnyEvent>;
    this.port.onmessage = ({ data }: MessageEvent<ToWorklet>) => {
      for (const e of data.events) this.engine.send(e);
    };
  }

  private post(m: FromWorklet) {
    this.port.postMessage(m);
  }

  process(_: Float32Array[][], [[l, r], ...parts]: Float32Array[][]) {
    this.engine.time = currentTime;
    this.engine.process(l, r, this.layers);
    const { peaks, layers } = this;
    // An output nobody is listening to has no channels.
    parts.forEach(([out], i) => out?.set(layers[i]));
    for (let i = 0; i < l.length; i++) {
      peaks[0] = Math.max(peaks[0], Math.abs(l[i]), Math.abs(r[i]));
      for (let k = 0; k < layers.length; k++) peaks[k + 1] = Math.max(peaks[k + 1], Math.abs(layers[k][i]));
    }
    if (++this.ticks % REPORT_EVERY === 0) {
      const on = this.engine.voices.filter((v) => v.active);
      const voices = new Float32Array(on.length * 6);
      on.forEach((v, i) => voices.set([v.id, v.x, v.y, v.level, v.source, v.pitch], i * 6));
      this.post({ time: currentTime, voices, peaks, inside: this.engine.inside, detail: this.engine.detail });
      this.peaks = new Float32Array(peaks.length);
    }
    return true;
  }
}

/** Hears everything that goes to the speakers, whichever program it is from. */
class TapeProcessor extends AudioWorkletProcessor {
  private readonly tape = new Tape(sampleRate, (said) => this.port.postMessage(said));
  constructor() {
    super();
    // Nothing to begin, or the seconds to fade out over.
    this.port.onmessage = ({ data }: MessageEvent<number | null>) => (data === null ? this.tape.start(currentTime) : this.tape.end(data));
  }
  process([[l, r]]: Float32Array[][], [[out]]: Float32Array[][]) {
    this.tape.hear(l, r, out.length);
    return true;
  }
}

registerProcessor('program', ProgramProcessor);
registerProcessor('tape', TapeProcessor);
