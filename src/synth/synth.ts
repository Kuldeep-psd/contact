import type { SynthEvent } from './engine';
import reverbUrl from './reverb.wasm?url';
import { encodeWav } from './wav';
import type { FromWorklet, ToWorklet } from './worklet';
import workletUrl from './worklet.ts?worker&url';

export interface Sounding {
  id: number;
  x: number;
  y: number;
  level: number;
}

/** The page's side of the instrument: owns the audio context and survives interruptions. */
export class Synth {
  voices: Sounding[] = [];
  recording = false;
  onState: (running: boolean) => void = () => {};
  onRecording: (on: boolean) => void = () => {};
  private readonly ctx: AudioContext;
  private node?: AudioWorkletNode;
  private readonly pending: SynthEvent[] = [];
  private outbox: SynthEvent[] = [];
  private takes: Float32Array[] = [];
  private finish?: (b: Blob) => void;
  private checking = false;
  readonly ready: Promise<void>;

  constructor(polyphony: number) {
    // Lets iPhones play with the mute switch on, as music apps do.
    const session = (navigator as { audioSession?: { type: string } }).audioSession;
    if (session) session.type = 'playback';
    // One rate everywhere, so it sounds the same on every machine.
    this.ctx = new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 });
    this.ctx.onstatechange = () => this.onState(this.running);
    this.ready = this.load(polyphony);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) void this.revive();
    });
  }

  private async load(polyphony: number) {
    const [reverb] = await Promise.all([fetch(reverbUrl).then((r) => r.arrayBuffer()), this.ctx.audioWorklet.addModule(workletUrl)]);
    const node = new AudioWorkletNode(this.ctx, 'grass', { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { reverb, polyphony } });
    node.port.onmessage = ({ data }: MessageEvent<FromWorklet>) => {
      if ('voices' in data) {
        const v = data.voices;
        this.voices = Array.from({ length: v.length / 4 }, (_, i) => ({ id: v[i * 4], x: v[i * 4 + 1], y: v[i * 4 + 2], level: v[i * 4 + 3] }));
      } else if (data.take) this.takes.push(data.take);
      else {
        this.finish?.(encodeWav(this.takes, this.ctx.sampleRate));
        this.takes = [];
      }
    };
    node.onprocessorerror = () => console.error('The audio engine stopped. Reload the page to restart it.');
    node.connect(this.ctx.destination);
    this.node = node;
    if (this.pending.length) this.post({ events: this.pending.splice(0) });
  }

  private post(m: ToWorklet) {
    this.node?.port.postMessage(m);
  }

  get running() {
    return this.ctx.state === 'running' && !!this.node;
  }
  get time() {
    return this.ctx.currentTime;
  }
  /** Seconds from a touch to the speaker, as far as the browser can tell. */
  get latency() {
    return this.ctx.baseLatency + (this.ctx.outputLatency || 0);
  }

  /** Must be called from a press, lift or key: browsers keep pages silent until then. */
  wake() {
    if (this.ctx.state !== 'running') void this.ctx.resume();
  }

  /** Phones can report a running context that is in fact stuck after a call or a lock. Restart it if so. */
  private async revive() {
    if (this.checking || this.ctx.state === 'closed') return;
    this.checking = true;
    const t = this.ctx.currentTime;
    await new Promise((r) => setTimeout(r, 250));
    if (this.ctx.state === 'running' && this.ctx.currentTime === t) {
      await this.ctx.suspend();
      await new Promise((r) => setTimeout(r, 250));
      await this.ctx.resume();
    }
    this.checking = false;
  }

  /** Events sent in one turn go to the audio thread together. */
  send = (e: SynthEvent) => {
    if (!this.node) {
      // Notes from before the engine loaded are stale by now; settings are not.
      if (e.type === 'params') this.pending.push(e);
      return;
    }
    if (!this.outbox.length) queueMicrotask(() => this.post({ events: this.outbox.splice(0) }));
    this.outbox.push(e);
  };

  startRecording() {
    this.takes = [];
    this.recording = true;
    this.post({ record: true });
    this.onRecording(true);
  }

  stopRecording(): Promise<Blob> {
    this.recording = false;
    this.onRecording(false);
    return new Promise((resolve) => {
      this.finish = resolve;
      this.post({ record: false });
    });
  }
}
