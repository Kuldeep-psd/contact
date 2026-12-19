import reverbUrl from './reverb.wasm?url';
import { encodeWav } from './wav';
import type { AnyEvent, FromWorklet, ProgramId, ToWorklet } from './worklet';
import workletUrl from './worklet.ts?worker&url';

export interface Sounding {
  id: number;
  x: number;
  y: number;
  level: number;
  /** Who played it: 0 you, 1 the wind, 2 and up the trails. */
  source: number;
  pitch: number;
}

/** The page's side of the instrument: owns the audio context and survives interruptions. */
export class Synth {
  voices: Sounding[] = [];
  /** What the engine says it is doing. Empty until it has said. */
  inside: Record<string, number> = {};
  detail?: Float32Array;
  /** The node's outputs, for display: the whole, then its layers. They only receive sound while watching. */
  readonly probes: AnalyserNode[];
  private watching = false;
  recording = false;
  onState: (running: boolean) => void = () => {};
  /** Every 32 ms: how loud each part of the sound has been since the last time. */
  onReport: (time: number, peaks: Float32Array) => void = () => {};
  onRecording: (on: boolean) => void = () => {};
  private readonly ctx: AudioContext;
  private readonly parts: Promise<ArrayBuffer>;
  /** Each program's engine, kept once made, and the fader it is heard through. */
  private readonly nodes = new Map<ProgramId, { node: AudioWorkletNode; fader: GainNode }>();
  private node?: AudioWorkletNode;
  private readonly pending: AnyEvent[] = [];
  private outbox: AnyEvent[] = [];
  private takes: Float32Array[] = [];
  private finish?: (b: Blob) => void;
  private checking = false;
  private wanted?: ProgramId;

  constructor(private readonly polyphony: number, latencyHint: AudioContextLatencyCategory) {
    // Lets iPhones play with the mute switch on, as music apps do.
    const session = (navigator as { audioSession?: { type: string } }).audioSession;
    if (session) session.type = 'playback';
    // One rate everywhere, so it sounds the same on every machine.
    this.ctx = new AudioContext({ latencyHint, sampleRate: 48000 });
    this.probes = Array.from({ length: 6 }, () => new AnalyserNode(this.ctx, { fftSize: 2048, smoothingTimeConstant: 0.75 }));
    this.ctx.onstatechange = () => this.onState(this.running);
    this.parts = Promise.all([fetch(reverbUrl).then((r) => r.arrayBuffer()), this.ctx.audioWorklet.addModule(workletUrl)]).then(([r]) => r);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) void this.revive();
    });
  }

  private make(program: ProgramId, reverb: ArrayBuffer) {
    const node = new AudioWorkletNode(this.ctx, 'program', { numberOfInputs: 0, numberOfOutputs: 6, outputChannelCount: [2, 1, 1, 1, 1, 1], processorOptions: { program, reverb, polyphony: this.polyphony } });
    node.port.onmessage = ({ data }: MessageEvent<FromWorklet>) => {
      // One that has been left may still have a report on the way. The end of a recording is always wanted.
      if (node !== this.node && 'voices' in data) return;
      if ('voices' in data) {
        const v = data.voices;
        this.inside = data.inside as Record<string, number>;
        this.detail = data.detail;
        this.voices = Array.from({ length: v.length / 6 }, (_, i) => {
          const [id, x, y, level, source, pitch] = v.subarray(i * 6, i * 6 + 6);
          return { id, x, y, level, source, pitch };
        });
        this.onReport(data.time, data.peaks);
      } else if (data.take) this.takes.push(data.take);
      else {
        this.finish?.(encodeWav(this.takes, this.ctx.sampleRate));
        this.takes = [];
      }
    };
    node.onprocessorerror = () => console.error('The audio engine stopped. Reload the page to restart it.');
    const made = { node, fader: new GainNode(this.ctx, { gain: 0 }) };
    node.connect(made.fader);
    this.nodes.set(program, made);
    return made;
  }

  /** Brings a program's sound up and the last one's down. Until it is ready, notes are dropped and settings wait. */
  async use(program: ProgramId) {
    const left = this.node;
    if (left) {
      // What was said to it just now, such as the pedal coming up, must still arrive.
      if (this.outbox.length) this.post({ events: this.outbox.splice(0) });
      const { fader } = [...this.nodes.values()].find((n) => n.node === left)!;
      if (this.watching) this.watchNode(left, false);
      this.node = undefined;
      fader.gain.setTargetAtTime(0, this.ctx.currentTime, 0.06);
      // Off the air once faded, so only the one you play costs anything.
      setTimeout(() => this.node !== left && fader.disconnect(), 500);
    }
    this.voices = [];
    this.detail = undefined;
    this.inside = {};
    this.pending.length = 0;
    this.wanted = program;
    const reverb = await this.parts;
    if (this.wanted !== program) return;
    const { node, fader } = this.nodes.get(program) ?? this.make(program, reverb);
    this.node = node;
    // What it was playing when it was left is over.
    this.post({ events: [{ type: 'panic' }, ...this.pending.splice(0)] });
    fader.connect(this.ctx.destination);
    fader.gain.setTargetAtTime(1, this.ctx.currentTime + 0.04, 0.02);
    if (this.watching) this.watchNode(node, true);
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

  /** Stops time, sound and all, until the next wake. */
  rest() {
    void this.ctx.suspend();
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
  send = (e: AnyEvent) => {
    if (!this.node) {
      // Notes from before the engine loaded are stale by now; settings are not.
      if (e.type === 'params' || e.type === 'tune') this.pending.push(e);
      return;
    }
    if (!this.outbox.length) queueMicrotask(() => this.post({ events: this.outbox.splice(0) }));
    this.outbox.push(e);
  };

  /** Starts or stops feeding the probes. */
  watch(on: boolean) {
    this.watching = on;
    if (this.node) this.watchNode(this.node, on);
  }

  private watchNode(node: AudioWorkletNode, on: boolean) {
    this.probes.forEach((p, i) => {
      if (on) node.connect(p, i);
      else node.disconnect(p, i);
    });
  }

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
