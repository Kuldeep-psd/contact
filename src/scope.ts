import type { Synth } from './synth/synth';

const LAYERS = ['Waves', 'Strings', 'Halo', 'Echo', 'Reverb', 'What you hear'];
const FLOOR = -60;
const LOW = 40;
const HIGH = 12000;
const toDb = (x: number) => 20 * Math.log10(x + 1e-9);

/** The panel under the field: every layer of the sound as the engine makes it, and their sum. */
export class Scope {
  private readonly cells: { canvas: HTMLCanvasElement; detail: HTMLElement; meter: HTMLElement; scale: number; level: number }[];
  private readonly wave = new Float32Array(2048);
  private readonly bins = new Float32Array(1024);
  private written = 0;

  constructor(root: HTMLElement, private readonly synth: Synth) {
    this.cells = LAYERS.map((name) => {
      const cell = document.createElement('section');
      const canvas = document.createElement('canvas');
      canvas.setAttribute('aria-hidden', 'true');
      const meter = Object.assign(document.createElement('div'), { className: 'meter' });
      const detail = document.createElement('p');
      cell.append(Object.assign(document.createElement('h2'), { textContent: name }), canvas, meter, detail);
      root.append(cell);
      return { canvas, detail, meter, scale: 0, level: FLOOR };
    });
  }

  /** Call once a frame while the panel is open. */
  draw(now: number) {
    this.cells.forEach((c, i) => {
      const probe = this.synth.probes[i];
      const g = c.canvas.getContext('2d')!;
      const ratio = Math.min(2, devicePixelRatio);
      const [w, h] = [c.canvas.clientWidth, c.canvas.clientHeight];
      if (c.canvas.width !== Math.round(w * ratio) || c.canvas.height !== Math.round(h * ratio)) {
        c.canvas.width = Math.round(w * ratio);
        c.canvas.height = Math.round(h * ratio);
      }
      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      g.clearRect(0, 0, w, h);
      const { wave } = this;
      probe.getFloatTimeDomainData(wave);
      const peak = wave.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
      // The line shows shape, so quiet layers are enlarged; the bar under it shows how loud each really is.
      c.scale = Math.max(peak, c.scale * 0.95, 0.002);
      c.level = Math.max(toDb(peak), c.level - 1.2, FLOOR);
      c.meter.style.setProperty('--level', String(1 - c.level / FLOOR));

      const sum = i === LAYERS.length - 1;
      if (sum) this.spectrum(g, probe, w, h);
      // Start where the wave rises through zero, so a steady note stands still.
      const span = 1024;
      let from = 0;
      while (from < wave.length - span && !(wave[from] <= 0 && wave[from + 1] > 0)) from++;
      g.beginPath();
      for (let x = 0; x <= w; x++) g.lineTo(x, h / 2 - (wave[from + Math.floor((x / w) * (span - 1))] / c.scale) * h * 0.44);
      g.strokeStyle = sum ? '#ffd977' : '#dfe0bb';
      g.lineWidth = 1.5;
      g.lineJoin = 'round';
      g.stroke();
    });
    // Numbers that change every frame cannot be read.
    if (now - this.written > 0.25) {
      this.written = now;
      this.write();
    }
  }

  /** Low notes on the left, high on the right. */
  private spectrum(g: CanvasRenderingContext2D, probe: AnalyserNode, w: number, h: number) {
    probe.getFloatFrequencyData(this.bins);
    const hz = probe.context.sampleRate / probe.fftSize;
    const bars = Math.floor(w / 5);
    g.fillStyle = 'rgb(168 178 118 / 0.38)';
    for (let b = 0; b < bars; b++) {
      const at = (k: number) => (LOW * (HIGH / LOW) ** (k / bars)) / hz;
      let top = -120;
      for (let k = Math.round(at(b)); k <= Math.max(Math.round(at(b)), Math.floor(at(b + 1))); k++) top = Math.max(top, this.bins[k]);
      const tall = Math.max(0, Math.min(1, (top + 95) / 75)) * h;
      g.fillRect(b * 5, h - tall, 3, tall);
    }
  }

  private write() {
    const { inside: s, voices } = this.synth;
    const notes = voices.length;
    const hz = (v: number) => (v < 1000 ? `${Math.round(v / 10) * 10} Hz` : `${(v / 1000).toFixed(1)} kHz`);
    const sec = (v: number) => `${v.toFixed(1)} s`;
    const out = this.cells[LAYERS.length - 1].level;
    [
      notes ? `${notes} ${notes === 1 ? 'note' : 'notes'}, 4 waves each. Filter at ${hz(s.cutoff)}` : 'Four waves a note, through a filter',
      notes ? `Two a note, ringing ${sec(s.ring)}` : 'Two plucked strings a note',
      `${s.grains} ${s.grains === 1 ? 'grain' : 'grains'} of the last 3 s, some an octave up`,
      `Every ${Math.round(s.echo * 1000)} ms, ${Math.round(s.feedback * 100)}% comes back`,
      `Fades over ${sec(s.reverb)}`,
      out <= FLOOR ? 'Silent' : `Peak ${Math.round(out)} dB${s.squeeze < -0.5 ? `, held back ${Math.abs(s.squeeze).toFixed(1)} dB` : ''}`,
    ].forEach((text, i) => {
      if (this.cells[i].detail.textContent !== text) this.cells[i].detail.textContent = text;
    });
  }
}
