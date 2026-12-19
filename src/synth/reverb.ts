import meta from './reverb.json';

const MATHS: Record<string, (x: number, y: number) => number> = {
  cos: Math.cos, sin: Math.sin, tan: Math.tan, exp: Math.exp, log: Math.log, log10: Math.log10, pow: Math.pow, tanh: Math.tanh,
};

/** Runs the compiled Faust reverb. Write inL/inR, call process, read outL/outR. */
export class Reverb {
  readonly inL: Float32Array;
  readonly inR: Float32Array;
  readonly outL: Float32Array;
  readonly outR: Float32Array;
  private readonly x: {
    memory: WebAssembly.Memory;
    init(dsp: number, sr: number): void;
    instanceClear(dsp: number): void;
    compute(dsp: number, n: number, ins: number, outs: number): void;
    setParamValue(dsp: number, index: number, v: number): void;
  };
  private readonly ins: number;

  constructor(wasm: BufferSource, sampleRate: number, block: number) {
    const module = new WebAssembly.Module(wasm);
    const env = Object.fromEntries(WebAssembly.Module.imports(module).map((i) => [i.name, MATHS[i.name.replace(/^_|f$/g, '')]]));
    this.x = new WebAssembly.Instance(module, { env }).exports as unknown as typeof this.x;
    const { memory } = this.x;
    // Layout after the Faust state: two input pointers, two output pointers, then the four blocks.
    this.ins = Math.ceil(meta.size / 16) * 16;
    const audio = this.ins + 16;
    const need = audio + block * 16 - memory.buffer.byteLength;
    if (need > 0) memory.grow(Math.ceil(need / 65536));
    const at = [0, 1, 2, 3].map((i) => audio + i * block * 4);
    new Int32Array(memory.buffer, this.ins, 4).set(at);
    [this.inL, this.inR, this.outL, this.outR] = at.map((a) => new Float32Array(memory.buffer, a, block));
    this.x.init(0, sampleRate);
  }

  set(name: keyof typeof meta.params, value: number) {
    this.x.setParamValue(0, meta.params[name], value);
  }

  clear() {
    this.x.instanceClear(0);
  }

  process(n: number) {
    this.x.compute(0, n, this.ins, this.ins + 8);
  }
}
