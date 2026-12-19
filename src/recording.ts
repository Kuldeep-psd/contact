import type { Arrangement } from './arrangement';
import { narrow } from './device';
import { cutWav } from './synth/wav';
import { PEAK, type Recorder, type Take } from './take';
import { LONGEST, measure, Told, video, type Shape } from './video';
import { wipe } from './scope';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** Shows a word about what happened, with a way back if there is one. A second one does not take the first one's away. */
export function tell(text: string, action = '', then = () => {}) {
  const note = document.createElement('div');
  note.append(Object.assign(document.createElement('span'), { textContent: text }));
  if (action) {
    const button = Object.assign(document.createElement('button'), { type: 'button', textContent: action });
    button.onclick = () => {
      note.remove();
      then();
    };
    note.append(button);
  }
  const notices = $('notices');
  notices.append(note);
  if (notices.children.length > 2) notices.children[0].remove();
  const stay = () => setTimeout(() => note.remove(), action ? 12000 : 6000);
  // Its time begins when it can be read.
  if (document.hidden) document.addEventListener('visibilitychange', stay, { once: true });
  else stay();
  return note;
}

export function download(file: Blob, name: string) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const exact = (s: number) => `${Math.floor(s / 60)}:${(Math.floor((s % 60) * 10) / 10).toFixed(1).padStart(4, '0')}`;
const size = (bytes: number) => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`);

interface Host {
  recorder: Recorder;
  /** Whether there is sound to record yet. */
  ready(): boolean;
  start(): void;
  /** Keeps the instrument quiet while a recording plays. */
  hush(on: boolean): void;
  title(): string;
  arrangement(): Arrangement;
  openFile(file: File): void;
}

/** A recording, how it is trimmed, and whether it has been saved in any form. */
interface Held { take?: Take; from: number; to: number; saved: boolean }
const NONE: Held = { from: 0, to: 0, saved: true };

/** The panel behind the Record tab: one recording at a time, to hear, trim and export, and arrangements. */
export class Recording {
  private take?: Take;
  private from = 0;
  private to = 0;
  /** Whether it has been saved in any form. */
  private saved = true;
  private making?: AbortController;
  private part = 0;
  private readonly sound = new Audio();
  private readonly canvas = $('wave').querySelector('canvas')!;

  constructor(private readonly host: Host) {
    $('record').onclick = () => (host.recorder.on ? host.recorder.stop() : this.begin());
    $('play').onclick = () => (this.playing ? this.quiet() : this.play());
    $('discard').onclick = () => this.swap('Recording discarded.', NONE);
    this.sound.onended = () => this.quiet();
    // Media keys and unplugged headphones pause it too.
    this.sound.onpause = () => {
      if (!this.playing) this.quiet();
    };
    this.sound.ontimeupdate = () => this.over();
    for (const which of ['from', 'to'] as const) this.handle($<HTMLButtonElement>(which), which);
    // Anywhere else on the wave moves the playhead there.
    $('wave').onpointerdown = (e) => {
      if (!this.take || e.target !== this.canvas) return;
      const at = this.under(e);
      this.sound.currentTime = at < this.from || at > this.to ? this.from : at;
    };
    $('export').onchange = () => this.show();
    $('export').onsubmit = (e) => {
      e.preventDefault();
      if (this.making) this.making.abort();
      else void this.save();
    };
    $('open').onclick = () => $('file').click();
    $<HTMLInputElement>('file').onchange = ({ target }) => {
      const input = target as HTMLInputElement;
      if (input.files?.[0]) host.openFile(input.files[0]);
      input.value = '';
    };
    $<HTMLSelectElement>('shape').value = narrow ? 'tall' : 'wide';
    addEventListener('beforeunload', (e) => {
      if (!this.saved || this.making || host.recorder.on) e.preventDefault();
    });
    this.show();
  }

  private get playing() {
    return !this.sound.paused;
  }
  private get kind() {
    return new FormData($<HTMLFormElement>('export')).get('kind') as 'audio' | 'video' | 'arrangement';
  }

  private begin() {
    if (!this.host.ready()) return;
    this.quiet();
    this.host.start();
    this.show();
  }
  /** A recording has ended. The one before makes way for it. */
  finish(take: Take) {
    const replaces = this.take && !this.saved;
    this.swap('This replaced your last recording.', { take, from: 0, to: take.seconds, saved: false });
    // It may have ended by itself, as when another program was chosen.
    if (!replaces && $('recorder').hidden) tell(`Your recording ended at ${clock(take.seconds)}. It is under Record.`);
  }
  /** Puts one recording in the place of another, which can be had back if it would be lost. */
  private swap(text: string, { take, from, to, saved }: Held) {
    const was: Held = { take: this.take, from: this.from, to: this.to, saved: this.saved };
    this.quiet();
    Object.assign(this, { take, from, to, saved });
    URL.revokeObjectURL(this.sound.src);
    if (take) this.sound.src = URL.createObjectURL(take.audio);
    else this.sound.removeAttribute('src');
    this.show();
    if (was.take && !(was.saved && take)) tell(text, 'Undo', () => this.swap('Your newer recording was put away.', was));
  }

  private play() {
    if (!this.take) return;
    if (this.sound.currentTime < this.from || this.sound.currentTime > this.to - 0.05) this.sound.currentTime = this.from;
    this.host.hush(true);
    void this.sound.play().catch(() => this.quiet());
    this.show();
  }
  /** Stops playing it back, so that the instrument is heard again. */
  quiet() {
    this.sound.pause();
    this.host.hush(false);
    this.show();
  }

  /** Stops at the end that was trimmed to. */
  private over() {
    if (!this.playing || this.sound.currentTime < this.to) return;
    this.quiet();
    this.sound.currentTime = this.from;
  }

  private under(e: PointerEvent) {
    const { left, width } = this.canvas.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - left) / width)) * this.take!.seconds;
  }
  private cut(which: 'from' | 'to', at: number) {
    // Something is always left.
    const least = Math.min(0.1, this.take!.seconds);
    if (which === 'from') this.from = Math.max(0, Math.min(this.to - least, at));
    else this.to = Math.min(this.take!.seconds, Math.max(this.from + least, at));
    if (this.sound.currentTime < this.from) this.sound.currentTime = this.from;
    this.show();
  }
  private handle(button: HTMLButtonElement, which: 'from' | 'to') {
    let held = false;
    button.onpointerdown = (e) => {
      button.setPointerCapture(e.pointerId);
      held = true;
    };
    button.onpointermove = (e) => {
      if (held && this.take) this.cut(which, this.under(e));
    };
    button.onpointerup = button.onpointercancel = () => (held = false);
    button.onkeydown = (e) => {
      const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
      if (!step || !this.take) return;
      e.preventDefault();
      e.stopPropagation();
      this.cut(which, this[which] + step * (e.shiftKey ? 1 : 0.05));
    };
  }

  private async save() {
    const { take, kind, from, to } = this;
    if (kind === 'arrangement') {
      // Not called JSON, or some browsers would add that to its name.
      download(new Blob([JSON.stringify(this.host.arrangement())], { type: 'application/octet-stream' }), `${this.host.title()}.contact`);
      return;
    }
    if (!take) return;
    const audio = from || to < take.seconds ? await cutWav(take.audio, from, to, take.sampleRate) : take.audio;
    if (kind === 'audio') {
      download(audio, `${take.name}.wav`);
    } else {
      const making = (this.making = new AbortController());
      this.part = 0;
      this.show();
      try {
        const { file, kind: end } = await video(take, from, audio, $<HTMLSelectElement>('shape').value as Shape, making.signal, (part) => {
          if (Math.floor(part * 100) === Math.floor(this.part * 100)) return;
          this.part = part;
          this.show();
        });
        download(file, `${take.name}.${end}`);
        tell(`Your video is ready, ${size(file.size)}. It is with your downloads.`);
      } catch (e) {
        if (making.signal.aborted) return;
        console.error(e);
        tell(e instanceof Told ? e.message : 'The video could not be made. Try a shorter part, or reload the page and try again.');
        return;
      } finally {
        this.making = undefined;
        this.show();
      }
    }
    if (this.take === take) this.saved = true;
  }

  show() {
    const { take, kind, making, host: { recorder } } = this;
    const record = $<HTMLButtonElement>('record');
    const busy = recorder.on;
    record.textContent = recorder.ending ? 'Fading out' : busy ? 'Stop' : take ? 'Record again' : 'Record';
    record.setAttribute('aria-pressed', String(busy));
    record.disabled = recorder.ending || (!busy && !this.host.ready());
    $('play').hidden = $('discard').hidden = !take || busy;
    $('play').textContent = this.playing ? 'Pause' : 'Play';
    for (const which of ['from', 'to'] as const) {
      const b = $(which);
      b.hidden = !take || busy;
      if (!take) continue;
      b.style.left = `${(this[which] / take.seconds) * 100}%`;
      for (const [k, v] of Object.entries({ valuemin: 0, valuemax: take.seconds.toFixed(2), valuenow: this[which].toFixed(2), valuetext: exact(this[which]) })) b.setAttribute(`aria-${k}`, String(v));
    }
    const long = this.to - this.from;
    const [w, h] = measure($<HTMLSelectElement>('shape').value as Shape, long);
    const without = (kind !== 'arrangement' && !take) || busy;
    const tooLong = kind === 'video' && long > LONGEST;
    $('shape').parentElement!.hidden = kind !== 'video';
    $<HTMLSelectElement>('shape').disabled = !!making;
    $('about').textContent = making
      ? `Making the video, ${Math.round(this.part * 100)}%. You can go on playing.`
      : kind === 'arrangement' ? `All you have set up in ${this.host.title().split(',')[0]}, in a small file. Open it here to go on from there.`
      : busy ? 'Recording.' : !take ? 'Record something first.'
      : tooLong ? `A video can be ${LONGEST / 60} minutes long. Trim this first.`
      : kind === 'audio' ? `WAV, 24-bit, ${take.sampleRate / 1000} kHz, ${size(long * take.sampleRate * 6)}. Ready for any music software.`
      : `${w} by ${h}, with sound. Rings show where you point and touch; the buttons are left out.`;
    const save = $<HTMLButtonElement>('save');
    save.textContent = making ? 'Cancel' : `Export ${kind}`;
    save.disabled = !making && (without || tooLong);
    this.time();
  }
  private time() {
    const { take, host: { recorder } } = this;
    const text = recorder.on ? exact(recorder.seconds) : !take ? '' : this.playing ? `${exact(this.sound.currentTime - this.from)} of ${exact(this.to - this.from)}` : exact(this.to - this.from);
    if ($('length').textContent !== text) $('length').textContent = text;
  }

  /** The tab says when it is recording, and stops it, as the panel may be shut. */
  tab(open: boolean) {
    const { recorder } = this.host;
    const on = recorder.on && !open;
    const text = !on ? 'Record' : recorder.ending ? 'Fading out' : `Stop ${clock(recorder.seconds)}`;
    const tab = $('recording');
    if (tab.textContent === text) return;
    tab.textContent = text;
    tab.classList.toggle('on', on);
  }

  /** Call once a frame while the panel is open. */
  draw() {
    const { take, host: { recorder } } = this;
    this.over();
    this.time();
    const { g, w, h } = wipe(this.canvas);
    const style = getComputedStyle(this.canvas);
    const peaks = recorder.on ? recorder.peaks : take?.peaks;
    g.fillStyle = style.getPropertyValue('--chip');
    g.fillRect(0, h / 2 - 0.5, w, 1);
    if (!peaks?.length) return;
    // While it records the wave grows along the panel, and from ten seconds on it is all made to fit.
    const rate = (recorder.on ? 48000 : take!.sampleRate) / PEAK;
    const all = recorder.on ? Math.max(10 * rate, peaks.length) : peaks.length;
    const [ink, soft] = [style.color, style.getPropertyValue('--panel-soft')];
    for (let x = 0; x < w; x += 3) {
      let peak = 0;
      for (let i = Math.floor((x / w) * all); i < Math.min(peaks.length, Math.max(Math.floor((x / w) * all) + 1, ((x + 3) / w) * all)); i++) peak = Math.max(peak, peaks[i]);
      const at = recorder.on ? 0 : (x / w) * take!.seconds;
      if (recorder.on && (x / w) * all > peaks.length) break;
      const kept = recorder.on || (at >= this.from && at <= this.to);
      g.fillStyle = kept ? ink : soft;
      g.globalAlpha = kept ? 1 : 0.35;
      const tall = Math.max(1, Math.sqrt(peak) * h);
      g.fillRect(x, (h - tall) / 2, 2, tall);
    }
    g.globalAlpha = 1;
    if (take && !recorder.on && (this.playing || this.sound.currentTime > this.from)) {
      g.fillStyle = style.getPropertyValue('--mark');
      g.fillRect((this.sound.currentTime / take.seconds) * w - 1, 0, 2, h);
    }
  }
}
