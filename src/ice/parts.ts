import { SOURCES } from '../synth/instrument';
import type { Tempo } from '../tempo';
import type { Kept } from '../timeline';

/** A tap on sheet `i`. Beats are counted from where the part begins. */
export interface Hit { i: number; beat: number; vel: number; bright: number }
/** A moment of rubbing. `x` and `y` are where on the sheet, in its own size, and turn with it. */
export interface Rub { i: number; beat: number; speed: number; bright: number; x: number; y: number }
/** What one hand did from landing to lifting. `from` is the beat it landed on. */
export interface Gesture { from: number; hits: Hit[]; rubs: Rub[] }

/** Something kept, coming round for as long as you like. A sheet is in one part at most. */
export interface Part extends Kept {
  /** A hit added while the part was already going waits until `since`, as you have just heard it. */
  hits: (Hit & { since?: number })[];
  rubs: Rub[];
  /** The moments it sends a wave. */
  calls: { i: number; beat: number; force: number }[];
  /** The beat scheduled up to. */
  done: number;
}

export interface Play {
  hit(part: Part, hit: Hit, beat: number): void;
  rub(part: Part, rub: Rub, beat: number): void;
  call(part: Part, call: Part['calls'][number], beat: number): void;
}

const MOST = SOURCES - 2;
/** Beats between two kept moments of rubbing: well within the time after which the sound takes a hand to have lifted. */
export const STEP = 1 / 16;
export const BAR = 4;
/** How strong a wave rubbing sends. */
export const push = (speed: number) => 0.35 + 0.4 * speed;

/** What you have kept on the ice. Every part lasts whole bars, so they stay together. */
export class Parts {
  readonly list: Part[] = [];
  onChange: () => void = () => {};

  constructor(private readonly tempo: Tempo) {}

  /** The part a sheet is in. */
  on(i: number) {
    return this.list.find((p) => this.sheets(p).has(i));
  }
  sheets(p: Part) {
    return new Set([...p.hits, ...p.rubs].map((e) => e.i));
  }

  /** Keeps what a hand has just played, so that it comes round at the same moment of the bar. */
  keep({ from, hits, rubs }: Gesture, now: number): Part | undefined {
    if (!hits.length && !rubs.length) return;
    // Mostly in time, with a little of yours left in.
    const start = from + (Math.round(from * 4) / 4 - from) * 0.85;
    const steps = new Map<string, Rub>();
    for (const r of rubs) {
      const at = Math.round(r.beat / STEP);
      steps.set(`${r.i} ${at}`, { ...r, beat: at * STEP });
    }
    const sung = [...steps.values()].sort((a, b) => a.beat - b.beat);
    // The hand always slips a little; that is still a tap.
    const lasted = sung.length ? ((sung.at(-1)!.beat - sung[0].beat) * 60) / this.tempo.bpm : 0;
    if (lasted >= 0.25 || new Set(sung.map((r) => r.i)).size > 1) {
      const beats = Math.min(8, Math.max(1, Math.ceil((sung.at(-1)!.beat - 0.25) / BAR))) * BAR;
      for (const { i } of [...hits, ...sung]) this.clear(i);
      return this.add({ start, beats, hits, rubs: sung.filter((r) => r.beat < beats) }, now);
    }
    if (!hits.length) return;
    const [hit] = hits;
    const own = this.on(hit.i);
    if (!own) return this.add({ start, beats: BAR, hits: [{ ...hit, beat: 0 }], rubs: [] }, now);
    const beat = (((start - own.start) % own.beats) + own.beats) % own.beats;
    const apart = (h: Hit) => Math.min(Math.abs(h.beat - beat), own.beats - Math.abs(h.beat - beat));
    // The same moment again is the same note, struck anew.
    own.hits = own.hits.filter((h) => h.i !== hit.i || apart(h) > 0.2);
    own.hits.push({ ...hit, beat, since: start + 1 });
    this.plan(own);
    this.onChange();
    return own;
  }

  private add(p: Pick<Part, 'start' | 'beats' | 'hits' | 'rubs'>, now: number) {
    if (this.list.length === MOST) this.list.shift();
    let slot = 0;
    while (this.list.some((q) => q.slot === slot)) slot++;
    const part: Part = { ...p, slot, mute: false, solo: false, calls: [], done: Math.max(this.tempo.beatAt(now), p.start + p.beats - 0.01) };
    this.plan(part);
    this.list.push(part);
    this.onChange();
    return part;
  }

  /** Puts back one that was saved, at the same place in its loop. */
  put(saved: Pick<Part, 'slot' | 'mute' | 'solo' | 'start' | 'beats' | 'hits' | 'rubs'>, now: number) {
    const beat = this.tempo.beatAt(now);
    const start = saved.start + (Math.floor((beat - saved.start) / saved.beats) - 1) * saved.beats;
    const part: Part = { ...saved, start, calls: [], done: beat };
    this.plan(part);
    this.list.push(part);
    this.onChange();
  }

  /** Every tap sends a wave, unless one has only just left; a long song sends one every bar. */
  private plan(p: Part) {
    p.calls = [];
    let last = -Infinity;
    const moments = [...p.hits.map((h) => ({ i: h.i, beat: h.beat, force: h.vel, gap: 1 })), ...p.rubs.map((r) => ({ i: r.i, beat: r.beat, force: push(r.speed), gap: BAR }))];
    for (const { gap, ...call } of moments.sort((a, b) => a.beat - b.beat))
      if (call.beat - last >= gap) {
        p.calls.push(call);
        last = call.beat;
      }
  }

  remove(p: Part) {
    const at = this.list.indexOf(p);
    if (at < 0) return;
    this.list.splice(at, 1);
    this.onChange();
  }

  /** Takes sheets out of whatever they are in. */
  private drop(gone: (i: number) => boolean) {
    for (const p of [...this.list]) {
      if (![...this.sheets(p)].some(gone)) continue;
      p.hits = p.hits.filter((h) => !gone(h.i));
      p.rubs = p.rubs.filter((r) => !gone(r.i));
      if (p.hits.length || p.rubs.length) this.plan(p);
      else this.list.splice(this.list.indexOf(p), 1);
      this.onChange();
    }
  }
  clear(i: number) {
    this.drop((j) => j === i);
  }
  /** Only this many sheets are left. */
  limit(count: number) {
    this.drop((i) => i >= count);
  }
  empty() {
    this.list.length = 0;
    this.onChange();
  }

  /** Where a part's hand is at a beat, if it is rubbing then. */
  hand(p: Part, beat: number): Rub | undefined {
    if (beat < p.start + p.beats) return;
    const into = (beat - p.start) % p.beats;
    const next = p.rubs.findIndex((r) => r.beat > into);
    const at = (next < 0 ? p.rubs.length : next) - 1;
    const [a, b] = [p.rubs[at], p.rubs[at + 1]];
    if (!a || into - a.beat > 2 * STEP) return;
    if (!b || b.i !== a.i) return a;
    const u = Math.min(1, (into - a.beat) / (b.beat - a.beat));
    return { ...a, x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, speed: a.speed + (b.speed - a.speed) * u };
  }

  tick(now: number, until: number, play: Play) {
    const end = this.tempo.beatAt(until);
    for (const p of this.list) {
      // Anything that should already have sounded is dropped: late notes in a bunch are worse than a gap.
      const from = Math.max(p.done, this.tempo.beatAt(now));
      for (let pass = p.start + Math.floor((from - p.start) / p.beats) * p.beats; pass < end; pass += p.beats) {
        const due = <E extends { beat: number; since?: number }>(events: E[], then: (p: Part, e: E, beat: number) => void) => {
          for (const e of events) {
            const beat = pass + e.beat;
            if (beat >= from && beat < end && beat >= (e.since ?? -Infinity)) then(p, e, beat);
          }
        };
        due(p.hits, play.hit);
        due(p.rubs, play.rub);
        due(p.calls, play.call);
      }
      p.done = Math.max(p.done, end);
    }
  }
}
