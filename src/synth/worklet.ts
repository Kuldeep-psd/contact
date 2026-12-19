import { Engine, type Inside, type SynthEvent } from './engine';

declare const sampleRate: number;
declare const currentTime: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, ctor: new (o: { processorOptions: Options }) => AudioWorkletProcessor): void;

interface Options {
  reverb: ArrayBuffer;
  polyphony: number;
}
export type ToWorklet = { events: SynthEvent[] } | { record: boolean };
/** voices: id, x, y, level for each sounding voice. */
export type FromWorklet = { voices: Float32Array; inside: Inside } | { take: Float32Array | null };

const REPORT_EVERY = 12;
const TAKE_BLOCK = 8192;

class GrassProcessor extends AudioWorkletProcessor {
  private readonly engine: Engine;
  private ticks = 0;
  private take: Float32Array | null = null;
  private filled = 0;

  constructor({ processorOptions }: { processorOptions: Options }) {
    super();
    this.engine = new Engine(sampleRate, processorOptions.reverb, processorOptions.polyphony);
    this.port.onmessage = ({ data }: MessageEvent<ToWorklet>) => {
      if ('events' in data) for (const e of data.events) this.engine.send(e);
      else if (data.record) {
        this.take = new Float32Array(TAKE_BLOCK);
        this.filled = 0;
      } else if (this.take) {
        this.post({ take: this.take.slice(0, this.filled) });
        this.post({ take: null });
        this.take = null;
      }
    };
  }

  private post(m: FromWorklet) {
    this.port.postMessage(m);
  }

  process(_: Float32Array[][], [[l, r], ...layers]: Float32Array[][]) {
    this.engine.time = currentTime;
    // An output nobody is listening to has no channels.
    this.engine.process(l, r, layers.every((x) => x.length) ? layers.map((x) => x[0]) : undefined);
    if (this.take)
      for (let i = 0; i < l.length; i++) {
        this.take[this.filled++] = l[i];
        this.take[this.filled++] = r[i];
        if (this.filled === TAKE_BLOCK) {
          this.post({ take: this.take });
          this.take = new Float32Array(TAKE_BLOCK);
          this.filled = 0;
        }
      }
    if (++this.ticks % REPORT_EVERY === 0) {
      const on = this.engine.voices.filter((v) => v.active);
      const voices = new Float32Array(on.length * 4);
      on.forEach((v, i) => voices.set([v.id, v.x, v.y, v.level], i * 4));
      this.post({ voices, inside: this.engine.inside });
    }
    return true;
  }
}

registerProcessor('grass', GrassProcessor);
