import packUrl from '../gears/extras.flac?url';
import reverbUrl from './reverb.wasm?url';
import type { Taped } from './tape';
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

/** What a program needs of the sound. A film has one that only repeats what was heard. */
export type Sound = Pick<Synth, 'voices' | 'inside' | 'detail' | 'probes' | 'running' | 'time' | 'latency' | 'send' | 'listen'>;
/** What the engine said it was doing at one moment. */
export type Heard = Pick<FromWorklet, 'voices' | 'inside' | 'detail'>;

export function hear(sound: Pick<Sound, 'voices' | 'inside' | 'detail'>, { voices: v, inside, detail }: Heard) {
  sound.inside = inside as Record<string, number>;
  sound.detail = detail;
  sound.voices = Array.from({ length: v.length / 6 }, (_, i) => {
    const [id, x, y, level, source, pitch] = v.subarray(i * 6, i * 6 + 6);
    return { id, x, y, level, source, pitch };
  });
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
  onState: (running: boolean) => void = () => {};
  /** Every 32 ms: how loud each part of the sound has been since the last time. */
  onReport: (report: FromWorklet) => void = () => {};
  /** The engine broke, and only a reload brings it back. */
  onFail: () => void = () => {};
  private readonly ctx: AudioContext;
  private readonly parts: Promise<ArrayBuffer>;
  /** Each program's engine, kept once made, and the fader it is heard through. */
  private readonly nodes = new Map<ProgramId, { node: AudioWorkletNode; fader: GainNode }>();
  private node?: AudioWorkletNode;
  /** What every program goes through on its way to the speakers, and what records it. */
  private readonly out: GainNode;
  private tape?: AudioWorkletNode;
  private readonly pending: AnyEvent[] = [];
  private outbox: AnyEvent[] = [];
  private checking = false;
  private wanted?: ProgramId;

  constructor(private readonly polyphony: number, latencyHint: AudioContextLatencyCategory) {
    // Lets iPhones play with the mute switch on, as music apps do.
    const session = (navigator as { audioSession?: { type: string } }).audioSession;
    if (session) session.type = 'playback';
    // One rate everywhere, so it sounds the same on every machine.
    this.ctx = new AudioContext({ latencyHint, sampleRate: 48000 });
    this.out = new GainNode(this.ctx);
    this.out.connect(this.ctx.destination);
    this.probes = Array.from({ length: 6 }, () => new AnalyserNode(this.ctx, { fftSize: 2048, smoothingTimeConstant: 0.75 }));
    this.ctx.onstatechange = () => this.onState(this.running);
    this.parts = Promise.all([fetch(reverbUrl).then((r) => r.arrayBuffer()), this.ctx.audioWorklet.addModule(workletUrl)]).then(([r]) => {
      this.tape = new AudioWorkletNode(this.ctx, 'tape', { channelCount: 2, channelCountMode: 'explicit', outputChannelCount: [2] });
      // It adds nothing to the sound, but browsers only run what leads to the speakers.
      this.out.connect(this.tape).connect(this.ctx.destination);
      return r;
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) void this.revive();
    });
  }

  private make(program: ProgramId, reverb: ArrayBuffer) {
    const node = new AudioWorkletNode(this.ctx, 'program', { numberOfInputs: 0, numberOfOutputs: 6, outputChannelCount: [2, 1, 1, 1, 1, 1], processorOptions: { program, reverb, polyphony: this.polyphony } });
    node.port.onmessage = ({ data }: MessageEvent<FromWorklet>) => {
      // One that has been left may still have a report on the way.
      if (node !== this.node) return;
      hear(this, data);
      this.onReport(data);
    };
    node.onprocessorerror = () => this.onFail();
    // Its recordings come a moment later, and are silent until then.
    if (program === 'gears')
      void fetch(packUrl).then((r) => r.arrayBuffer()).then((b) => this.ctx.decodeAudioData(b)).then((a) => {
        const data = a.getChannelData(0).slice();
        node.port.postMessage({ events: [{ type: 'pack', data }] } satisfies ToWorklet, [data.buffer]);
      });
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
    fader.connect(this.out);
    fader.gain.setTargetAtTime(1, this.ctx.currentTime + 0.04, 0.02);
    if (this.watching) this.watchNode(node, true);
  }

  get sampleRate() {
    return this.ctx.sampleRate;
  }

  private post(m: ToWorklet) {
    // What is on a tape is handed over, not copied.
    this.node?.port.postMessage(m, m.events.flatMap((e) => (e.type === 'tape' ? [e.data.buffer] : [])));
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
    // Asked for even when it says it is running, as it may have been told to stop and not have done so yet.
    void this.ctx.resume();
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
    if (on === this.watching) return;
    this.watching = on;
    if (this.node) this.watchNode(this.node, on);
  }

  private watchNode(node: AudioWorkletNode, on: boolean) {
    this.probes.forEach((p, i) => {
      if (on) node.connect(p, i);
      else node.disconnect(p, i);
    });
  }

  /** Records what is heard from now on. `hear` gets the time it began at, the sound block by block, then null when it has faded out. */
  startTake(hear: (said: Taped) => void) {
    if (!this.tape) return false;
    this.tape.port.onmessage = ({ data }: MessageEvent<Taped>) => hear(data);
    this.tape.port.postMessage(null);
    return true;
  }
  endTake(seconds: number) {
    this.tape?.port.postMessage(seconds);
  }
  /** Hears a microphone as `startTake` hears the instrument, and is never heard itself. Returns what ends it. Only once running. */
  listen(stream: MediaStream, hear: (said: Taped) => void) {
    const mic = new MediaStreamAudioSourceNode(this.ctx, { mediaStream: stream });
    const tape = new AudioWorkletNode(this.ctx, 'tape', { channelCount: 2, channelCountMode: 'explicit', outputChannelCount: [2] });
    const quiet = new GainNode(this.ctx, { gain: 0 });
    // Browsers only run what leads to the speakers.
    mic.connect(tape).connect(quiet).connect(this.ctx.destination);
    tape.port.onmessage = ({ data }: MessageEvent<Taped>) => {
      hear(data);
      if (data === null) for (const node of [mic, tape, quiet]) node.disconnect();
    };
    tape.port.postMessage(null);
    return () => tape.port.postMessage(0.01);
  }
  /** Keeps the instrument quiet, as while a take is played back. */
  hush(on: boolean) {
    this.out.gain.setTargetAtTime(on ? 0 : 1, this.ctx.currentTime, 0.03);
  }
}
