import type { Sound } from './synth/synth';
import { COLUMNS, FIRST_SOURCE, SPAN, type Kept, type Timeline } from './timeline';

/** One colour a trail, in this order: told apart by colour-blind eyes too, and always beside a number. */
export const TRAIL_COLOURS = ['#3987e5', '#d95926', '#199e70', '#c98500', '#9085e9', '#d55181', '#008300', '#e66767'];

/** What one program puts in the panel: its parts and their readings, who plays beside you, and its colours. */
export interface Look {
  layers: string[];
  values(inside: Record<string, number>): string[];
  other: string;
  /** What one that was kept is called, before its number. */
  kept: string;
  wave: string;
  whole: string;
  panel: string;
  grid: string;
  bars: string;
  faint: string;
  text: string;
}

const FONT = '"Instrument Sans Variable", sans-serif';
const LOW = 40;
const HIGH = 14000;

export const el = (tag: string, props: object = {}, ...children: Node[]) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
};
const say = (e: HTMLElement, text: string) => {
  if (e.textContent !== text) e.textContent = text;
};

/** A canvas cleared and sized to its place on the page, measured in page pixels. */
export function wipe(canvas: HTMLCanvasElement) {
  const g = canvas.getContext('2d')!;
  const ratio = Math.min(2, devicePixelRatio);
  const [w, h] = [canvas.clientWidth, canvas.clientHeight];
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
  }
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, w, h);
  return { g, w, h };
}

/** One player over time: how loud it has been and which notes it began, up to now on the right, where its meter stands. */
class Track {
  readonly el: HTMLElement;
  readonly mute?: HTMLButtonElement;
  readonly solo?: HTMLButtonElement;
  private readonly canvas = el('canvas', { ariaHidden: 'true' }) as HTMLCanvasElement;
  private level = 0;

  constructor(public name: string, private readonly source: number, mixable: boolean, private readonly look: Look, private readonly colour = look.wave) {
    this.el = el('section', {}, el('h3', { textContent: name }));
    if (mixable) {
      const button = (textContent: string, what: string) => el('button', { type: 'button', textContent, className: what.toLowerCase() }) as HTMLButtonElement;
      this.el.append((this.mute = button('M', 'Mute')), (this.solo = button('S', 'Solo')));
      this.rename(name);
    }
    this.el.append(this.canvas);
  }

  /** Calls it something else, as a thing that has moved may now be. */
  rename(name: string) {
    this.name = name;
    say(this.el.firstElementChild as HTMLElement, name);
    for (const [b, what] of [[this.mute, 'Mute'], [this.solo, 'Solo']] as const) if (b) b.title = b.ariaLabel = `${what} ${name.toLowerCase()}`;
  }

  show(mute: boolean, solo: boolean, heard: boolean) {
    if (this.mute) this.mute.ariaPressed = String(mute);
    if (this.solo) this.solo.ariaPressed = String(solo);
    this.el.classList.toggle('off', !heard);
  }

  draw(line: Timeline, now: number) {
    const { g, w, h } = wipe(this.canvas);
    // Note names have a strip of their own above the wave.
    const top = 11;
    const mid = (top + h) / 2;
    const peaks = line.peaks[FIRST_SOURCE + this.source];
    // One scale for every track, so they can be compared. The curve lets quiet tails show beside loud notes.
    const curve = (peak: number) => Math.min(1, peak / 0.14) ** 0.5;

    this.level = Math.max(curve(peaks[(line.at - 1 + COLUMNS) % COLUMNS]), this.level * 0.94);
    g.fillStyle = this.look.grid;
    g.fillRect(w - 5, 1, 5, h - 2);
    g.fillStyle = this.colour;
    g.fillRect(w - 5, 1 + (h - 2) * (1 - this.level), 5, (h - 2) * this.level);

    const end = w - 10;
    g.beginPath();
    g.rect(0, 0, end, h);
    g.save();
    g.clip();
    const x = (time: number) => end - ((now - time) / SPAN) * end;
    g.fillStyle = this.look.grid;
    for (const b of line.beats) g.fillRect(x(b), 0, 1, h);

    g.beginPath();
    const columns: number[] = [];
    for (let k = 0; k < COLUMNS; k++) {
      const i = (line.at + k) % COLUMNS;
      if (line.times[i] > now - SPAN - 0.1) columns.push(i);
    }
    const tall = (i: number) => Math.max(0.5, curve(peaks[i]) * ((h - top) / 2 - 1));
    for (const i of columns) g.lineTo(x(line.times[i]), mid - tall(i));
    for (const i of columns.reverse()) g.lineTo(x(line.times[i]), mid + tall(i));
    g.fillStyle = this.colour;
    g.fill();

    g.fillStyle = this.look.text;
    for (const l of line.loops) if (l.source === this.source) g.fillRect(x(l.time) - 0.5, 0, 1.5, h);
    g.font = `600 11px ${FONT}`;
    g.lineWidth = 3;
    g.lineJoin = 'round';
    g.strokeStyle = this.look.panel;
    let free = -Infinity;
    for (const n of line.notes) {
      if (n.source !== this.source) continue;
      const left = x(n.time) + 3;
      n.named ??= left >= free;
      if (!n.named) continue;
      g.strokeText(n.name, left, 9);
      g.fillText(n.name, left, 9);
      free = left + g.measureText(n.name).width + 4;
    }
    g.restore();
  }
}

/** The shape of one part of the sound at this moment. */
class Wave {
  readonly canvas = el('canvas', { ariaHidden: 'true' }) as HTMLCanvasElement;
  private scale = 0;
  private static readonly samples = new Float32Array(2048);

  constructor(private readonly probe: AnalyserNode, private readonly colour: string, private readonly width: number) {}

  draw(under?: (g: CanvasRenderingContext2D, w: number, h: number) => void) {
    const { g, w, h } = wipe(this.canvas);
    under?.(g, w, h);
    const { samples } = Wave;
    this.probe.getFloatTimeDomainData(samples);
    let peak = 0;
    for (const v of samples) peak = Math.max(peak, Math.abs(v));
    // This shows shape, so quiet sounds are enlarged. The tracks and the dB show how loud.
    this.scale = Math.max(peak, this.scale * 0.95, 0.002);
    // Start where the wave rises through zero, so a steady note stands still.
    const span = 1024;
    let from = 0;
    while (from < samples.length - span && !(samples[from] <= 0 && samples[from + 1] > 0)) from++;
    g.beginPath();
    for (let x = 0; x <= w; x++) g.lineTo(x, h / 2 - (samples[from + Math.floor((x / w) * (span - 1))] / this.scale) * h * 0.42);
    g.strokeStyle = this.colour;
    g.lineWidth = this.width;
    g.lineJoin = 'round';
    g.stroke();
  }
}

/** The panel under the field. On the left, who has played what; on the right, the sound at this moment and what it is made of. */
export class Scope<K extends Kept = Kept> {
  /** The trail whose track is being pointed at. */
  onPoint: (trail: K | undefined) => void = () => {};
  /** A track's button was pressed. No trail means the wind. */
  onMix: (what: 'mute' | 'solo', trail?: K) => void = () => {};
  private readonly tracks = el('div', { className: 'tracks' });
  /** Its two halves, for the page. */
  readonly parts: HTMLElement[];
  private readonly you: Track;
  private readonly wind: Track;
  private readonly trails = new Map<K, Track>();
  private readonly tempo = el('p');
  private readonly loud = el('p');
  private readonly whole: Wave;
  private readonly layers: { wave: Wave; value: HTMLElement; title: HTMLElement }[];
  private readonly bins = new Float32Array(1024);
  private written = 0;

  /** Names one of the layers anew, as when what makes it changes. */
  name(layer: number, text: string) {
    this.layers[layer].title.textContent = text;
  }

  constructor(private readonly synth: Sound, private readonly line: Timeline, private readonly look: Look) {
    this.you = new Track('You', 0, false, look);
    this.wind = new Track(look.other, 1, true, look);
    this.whole = new Wave(synth.probes[0], look.whole, 2);
    this.layers = look.layers.map((name, i) => ({ wave: new Wave(synth.probes[1 + i], look.wave, 1.5), value: el('p'), title: el('h3', { textContent: name }) }));
    this.wire(this.wind);
    this.tracks.append(this.you.el, this.wind.el);
    const parts = this.layers.map(({ wave, value, title }) => el('section', {}, title, wave.canvas, value));
    this.parts = [
      el('div', {}, el('header', {}, el('h2', { textContent: `Last ${SPAN} seconds` }), this.tempo), this.tracks),
      el('div', { className: 'now' }, el('header', {}, el('h2', { textContent: 'Right now' }), this.loud), this.whole.canvas, el('div', { className: 'parts' }, ...parts)),
    ];
  }

  private wire(track: Track, trail?: K) {
    if (track.mute) track.mute.onclick = () => this.onMix('mute', trail);
    if (track.solo) track.solo.onclick = () => this.onMix('solo', trail);
  }

  /**
   * Matches the tracks to the trails there are and to whether the wind is on, and the buttons to what is muted. `gains` is how
   * loud each source is let through, and `names` what each is called, if not by its number.
   */
  show(list: K[], wind: { mute: boolean; solo: boolean } | null, gains: number[], names?: (trail: K) => string) {
    for (const [trail, track] of this.trails)
      if (!list.includes(trail)) {
        track.el.remove();
        this.trails.delete(trail);
      }
    for (const trail of list) {
      let track = this.trails.get(trail);
      if (!track) {
        const colour = TRAIL_COLOURS[trail.slot];
        this.line.forget(trail.slot + 2);
        this.trails.set(trail, (track = new Track(`${this.look.kept} ${trail.slot + 1}`, trail.slot + 2, true, this.look, colour)));
        this.wire(track, trail);
        track.el.style.setProperty('--trail', colour);
        track.el.onpointerenter = () => this.onPoint(trail);
        track.el.onpointerleave = () => this.onPoint(undefined);
        // Kept in order on the page as well as on screen, for the Tab key.
        const next = [...this.trails].filter(([t]) => t.slot > trail.slot).sort(([a], [b]) => a.slot - b.slot)[0];
        this.tracks.insertBefore(track.el, next?.[1].el ?? null);
      }
      const name = names?.(trail) ?? `${this.look.kept} ${trail.slot + 1}`;
      if (name !== track.name) track.rename(name);
      track.show(trail.mute, trail.solo, gains[trail.slot + 2] > 0);
    }
    this.wind.el.hidden = !wind;
    if (wind) this.wind.show(wind.mute, wind.solo, gains[1] > 0);
  }

  /** Takes one report from the engine. */
  record(time: number, peaks: Float32Array) {
    this.line.record(time, peaks, this.synth.voices, [...this.trails.keys()]);
  }

  /** Call once a frame while the panel is open. */
  draw(now: number) {
    for (const t of [this.you, this.wind, ...this.trails.values()]) if (!t.el.hidden) t.draw(this.line, this.synth.time);
    this.whole.draw((g, w, h) => this.spectrum(g, w, h));
    for (const l of this.layers) l.wave.draw();
    // Text that changes every frame cannot be read.
    if (now - this.written < 0.25) return;
    this.written = now;
    const { inside: s } = this.synth;
    const { peaks, at } = this.line;
    const peak = Math.max(...Array.from({ length: 30 }, (_, k) => peaks[0][(at - 1 - k + COLUMNS) % COLUMNS]));
    say(this.tempo, `${Math.round(this.line.tempo.bpm)} bpm`);
    if (!s.reverb) return; // Not started yet.
    say(this.loud, peak < 0.001 ? 'silent' : `${Math.round(20 * Math.log10(peak))} dB`);
    this.look.values(s).forEach((text, i) => say(this.layers[i].value, text));
  }

  /** Low notes on the left, high on the right. */
  private spectrum(g: CanvasRenderingContext2D, w: number, h: number) {
    const probe = this.synth.probes[0];
    probe.getFloatFrequencyData(this.bins);
    const hz = probe.context.sampleRate / probe.fftSize;
    const bars = Math.floor(w / 5);
    const floor = h - 15;
    g.fillStyle = this.look.bars;
    for (let b = 0; b < bars; b++) {
      const at = (k: number) => (LOW * (HIGH / LOW) ** (k / bars)) / hz;
      let top = -120;
      for (let k = Math.round(at(b)); k <= Math.max(Math.round(at(b)), Math.floor(at(b + 1))); k++) top = Math.max(top, this.bins[k]);
      const tall = Math.max(0, Math.min(1, (top + 95) / 75)) * floor;
      g.fillRect(b * 5, floor - tall, 3, tall);
    }
    g.fillStyle = this.look.faint;
    g.font = `450 11px ${FONT}`;
    for (const [f, name] of [[100, '100 Hz'], [1000, '1 kHz'], [10000, '10 kHz']] as const) g.fillText(name, (Math.log(f / LOW) / Math.log(HIGH / LOW)) * w - 12, h - 3);
  }
}
