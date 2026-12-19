/** The one beat everything that plays by itself shares. Changing the tempo bends time from now on; it never jumps. */
export class Tempo {
  private beat0 = 0;
  private time0 = 0;

  constructor(public bpm = 72) {}

  /** Keeps the same time as another. */
  like({ bpm, beat0, time0 }: Tempo) {
    Object.assign(this, { bpm, beat0, time0 });
    return this;
  }

  beatAt(time: number) {
    return this.beat0 + ((time - this.time0) * this.bpm) / 60;
  }

  timeAt(beat: number) {
    return this.time0 + ((beat - this.beat0) * 60) / this.bpm;
  }

  set(bpm: number, now: number) {
    if (bpm === this.bpm) return;
    this.beat0 = this.beatAt(now);
    this.time0 = now;
    this.bpm = bpm;
  }
}
