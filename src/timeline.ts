import { LAYERS, SOURCES } from './synth/instrument';
import type { Sounding } from './synth/synth';
import type { Tempo } from './tempo';

/** Seconds of the past it keeps. */
export const SPAN = 16;
/** The whole, its layers, then each source: the order the engine reports loudness in. */
export const FIRST_SOURCE = 1 + LAYERS;
/** A report comes every 32 ms; this is a little over SPAN of them. */
export const COLUMNS = 512;

/** Something that comes round every so many beats, in its place among the sources after you and the wind. */
export interface Loop {
  slot: number;
  start: number;
  beats: number;
}

/** One that is there because you kept it, with its own buttons in the Sound panel. At most one of these is on. */
export interface Kept extends Loop {
  mute: boolean;
  solo: boolean;
}

/** What has sounded lately: how loud every part was, where notes began, where beats fell and where trails came round. */
export class Timeline {
  readonly times = new Float64Array(COLUMNS).fill(-Infinity);
  readonly peaks = Array.from({ length: FIRST_SOURCE + SOURCES }, () => new Float32Array(COLUMNS));
  /** Where the next report goes, and so also where the oldest one is. */
  at = 0;
  beats: number[] = [];
  /** `named` is whether there was room to write its name. It is decided once, so names do not jump about. */
  notes: { source: number; time: number; name: string; named?: boolean }[] = [];
  loops: { source: number; time: number }[] = [];
  private heard = new Set<number>();
  private last = Infinity;

  constructor(readonly tempo: Tempo, private readonly noteName: (pitch: number, id: number) => string) {}

  /** Takes one report from the engine. Beats are kept as times, so a change of tempo leaves the past where it was. */
  record(time: number, peaks: Float32Array, voices: Sounding[], trails: Loop[]) {
    this.times[this.at] = time;
    this.peaks.forEach((p, i) => (p[this.at] = peaks[i]));
    this.at = (this.at + 1) % COLUMNS;

    for (const v of voices) if (!this.heard.has(v.id)) this.notes.push({ source: v.source, time, name: this.noteName(v.pitch, v.id) });
    this.heard = new Set(voices.map((v) => v.id));

    const { tempo } = this;
    const [from, to] = [this.last, tempo.beatAt(time)];
    this.last = to;
    for (let b = Math.floor(from) + 1; b <= to; b++) this.beats.push(tempo.timeAt(b));
    for (const t of trails) {
      const pass = t.start + Math.floor((to - t.start) / t.beats) * t.beats;
      if (pass > from && pass >= t.start) this.loops.push({ source: t.slot + 2, time: tempo.timeAt(pass) });
    }
    const recent = (t: number) => t > time - SPAN;
    this.beats = this.beats.filter(recent);
    this.notes = this.notes.filter((n) => recent(n.time));
    this.loops = this.loops.filter((l) => recent(l.time));
  }

  /** A new trail has taken this place, so what the last one left there is not its past. */
  forget(source: number) {
    this.peaks[FIRST_SOURCE + source].fill(0);
    this.notes = this.notes.filter((n) => n.source !== source);
    this.loops = this.loops.filter((l) => l.source !== source);
  }
}
