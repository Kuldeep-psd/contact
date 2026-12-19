/** How much is sent at once: 4096 moments of left and right. */
export const BLOCK = 8192;
/** Seconds it fades in over, so that it does not click. */
const IN = 0.01;

/** What a tape says: the time it began at, then its blocks, then null when it has faded out. */
export type Taped = number | Float32Array | null;

/** Records what it hears, block by block, and fades out when told to end. */
export class Tape {
  private block?: Float32Array;
  private filled = 0;
  private level = 0;
  /** Seconds it fades out over, once it is to end. */
  private out = 0;

  constructor(private readonly sampleRate: number, private readonly send: (said: Taped) => void) {}

  start(now: number) {
    this.block = new Float32Array(BLOCK);
    this.filled = this.level = this.out = 0;
    this.send(now);
  }
  end(seconds: number) {
    this.out = seconds;
  }

  /** Channels are missing while nothing is connected, which is silence. */
  hear(l: Float32Array | undefined, r: Float32Array | undefined, length: number) {
    for (let i = 0; this.block && i < length; i++) {
      this.level = this.out ? this.level - 1 / (this.out * this.sampleRate) : Math.min(1, this.level + 1 / (IN * this.sampleRate));
      const over = this.level <= 0;
      if (!over) {
        const gain = this.level * this.level;
        this.block[this.filled++] = l ? l[i] * gain : 0;
        this.block[this.filled++] = r ? r[i] * gain : 0;
      }
      if (over || this.filled === BLOCK) {
        if (this.filled) this.send(this.filled === BLOCK ? this.block : this.block.slice(0, this.filled));
        this.filled = 0;
        this.block = over ? undefined : new Float32Array(BLOCK);
        if (over) this.send(null);
      }
    }
  }
}
