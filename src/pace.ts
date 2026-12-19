import { film } from './asked';

/**
 * How sharp to draw. Gives up sharpness for smoothness, but only where that works: browsers also cap the frame rate
 * themselves (low power mode, for one), and then a blurrier picture would be no faster.
 */
export class Pace {
  /** While a video is made everything is slower, which says nothing about how it runs. */
  static held = false;
  ratio: number;
  private pace = 1 / 60;
  private frames = 0;
  private settled = !!film;
  private before: { pace: number; ratio: number } | null = null;

  constructor(narrow: boolean) {
    this.ratio = film || Math.min(devicePixelRatio, narrow ? 1.75 : 2);
  }

  /** Call once a frame. True when the sharpness has just changed. */
  step(dt: number) {
    if (this.settled || Pace.held || dt > 0.2) return false;
    this.pace += (dt - this.pace) * 0.04;
    if (++this.frames < 90) return false;
    this.frames = 0;
    if (this.before && this.pace > this.before.pace * 0.85) {
      this.ratio = this.before.ratio;
      this.settled = true;
    } else if (this.pace > 0.021 && this.ratio > 1) {
      this.before = { pace: this.pace, ratio: this.ratio };
      this.ratio = Math.max(1, this.ratio - 0.35);
    } else {
      this.before = null;
      return false;
    }
    return true;
  }
}
