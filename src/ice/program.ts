import { calm } from '../device';
import type { Program, Shell } from '../program';
import { Scope } from '../scope';
import { load, save } from '../settings';
import { Timeline } from '../timeline';
import { Tuning } from '../tuning';
import { SHEETS, VOICES, type IceEvent } from './events';
import { Pond } from './pond';
import { Scene, type Ring, type Touch } from './scene';
import { DEFAULTS, GROUPS, STORE } from './settings';
import { HANDS, WAVES } from './shaders';

const canvas = document.querySelector<HTMLCanvasElement>('#ice canvas')!;
const labels = document.querySelector<HTMLElement>('#ice .names')!;

/** A wave going out from a sheet. Every other sheet it reaches sounds once, and sends nothing on, so it always dies out. */
interface Wave {
  from: number;
  x: number;
  y: number;
  /** On the audio clock. */
  born: number;
  force: number;
  /** Sixteenths already taken, if it keeps time: one that repeats does, so that where the sheets lie is a rhythm. */
  slots?: Set<number>;
  /** Who it has yet to reach. */
  left: Set<number>;
  /** When it was cut short by the next one. */
  ended?: number;
}

interface Hand {
  kind: 'ice' | 'water';
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** 0..1, eased. */
  speed: number;
  /** The sheet under it, and how far out on it. */
  on?: number;
  out: number;
  /** Page time of the press, and of the last movement. */
  from: number;
  moved: number;
  /** Whether it has begun to rub. */
  rubbing: boolean;
  /** Whether it has pushed anything or gone anywhere. */
  gone: boolean;
}

/** Seconds a hand must rest before it starts to close the note under it, or to quiet everything from the water. */
const REST = 0.22;
/** How much a key that has been let go closes its note. */
const LIFTED = 0.5;
const clamp = (x: number) => Math.max(0, Math.min(1, x));

/** Sheets of ice on still water. A tap rings one, rubbing makes it sing, and its waves set off the others. */
export function ice(shell: Shell): Program {
  const { synth, tempo, clock } = shell;
  const settings = load(STORE, DEFAULTS);
  const scene = new Scene(canvas);
  const pond = new Pond();
  let tuning: Tuning;
  let notes: ReturnType<Tuning['note']>[] = [];
  let marks: HTMLElement[] = [];
  const tune = () => {
    try {
      tuning = new Tuning(settings);
    } catch {
      Object.assign(settings, { key: DEFAULTS.key, scale: DEFAULTS.scale });
      tuning = new Tuning(settings);
    }
    notes = pond.floes.map((_, i) => tuning.note(i));
    marks = notes.map(({ name, tonic }, i) => {
      const m = Object.assign(document.createElement('span'), { textContent: name, className: tonic ? 'tonic' : '' });
      m.hidden = settings.names === 'none' || (settings.names === 'key' && !tonic);
      m.style.fontSize = `${Math.max(13, pond.floes[i].r * 0.24)}px`;
      return m;
    });
    labels.replaceChildren(...marks);
    synth.send({ type: 'tune', pitches: notes.map((n) => n.pitch) });
  };

  const hands = new Map<number, Hand>();
  let waves: Wave[] = [];
  /** The sheet that keeps sending waves, and the beat of its next one. */
  let spring: { i: number; next: number; bar: number } | undefined;
  /** Sheets about to be moved by a wave: when, which, from where and how much. */
  let dips: { at: number; i: number; x: number; y: number; force: number }[] = [];

  // ---- Sound ----

  /** Before the sound has started, only the press that is starting it may play. */
  const early = () => !synth.running && clock() - shell.woken() > 1;
  const send = (e: IceEvent) => {
    if (!early()) synth.send(e);
  };
  /** How closed each voice is, so the engine is only told of changes. */
  const closed = new Float32Array(VOICES);
  const close = (voice: number, amount: number) => {
    if (Math.abs(amount - closed[voice]) < 0.02 && (amount || !closed[voice])) return;
    closed[voice] = amount;
    synth.send({ type: 'damp', voice, amount });
  };

  const open = () => {
    closed.fill(0);
    for (let voice = 0; voice < VOICES; voice++) synth.send({ type: 'damp', voice, amount: 0 });
  };

  let wheel = 0;
  const pushSound = () => {
    const { tone, ring, strike, space, volume, a4, bpm } = settings;
    synth.send({ type: 'params', values: { tone, ring, strike, space, volume, bend: wheel + 12 * Math.log2(a4 / 440) } });
    tempo.set(bpm, synth.time);
  };
  /** Where each voice is heard. Spare ones are sent their places as they are used. */
  const places = { xs: Array<number>(VOICES).fill(0.5), ys: Array<number>(VOICES).fill(0.3) };
  const pushPlaces = () => {
    pond.floes.forEach((f, i) => {
      places.xs[i] = clamp(f.x / pond.width);
      places.ys[i] = clamp(1 - f.y / pond.height);
    });
    synth.send({ type: 'place', xs: places.xs, ys: places.ys });
  };

  const timeline = new Timeline(tempo, (pitch) => tuning.describe(pitch).name);
  const scope = new Scope(synth, timeline, {
    layers: ['Body', 'Shimmer', 'Touch', 'Room'],
    values: (s) => [`${Math.round(s.body)} Hz`, `${s.ring.toFixed(1)} s`, `${Math.round(s.rub * 100)}%`, `${s.reverb.toFixed(1)} s`],
    other: 'Waves', mixable: false,
    wave: '#8fc4c6', whole: '#f0c795', panel: '#071a20', grid: '#14313a', bars: '#234a54', faint: '#7fa3a8', text: '#e2f0ef',
  });

  // ---- Waves ----

  /** Pixels a wave covers in a beat: a quarter of the screen, the long way. */
  const pace = () => Math.max(pond.width, pond.height) / 4;
  /** How strong it still is after this many beats. */
  const fade = (beats: number) => 0.8 * Math.exp(-0.6 * beats);

  /** Cuts short what is still on its way. Fast playing is heard by itself, and the last note is the one that is answered. */
  function hush() {
    for (const w of waves)
      if (w.ended === undefined) {
        w.ended = synth.time;
        w.left.clear();
      }
    synth.send({ type: 'calm' });
  }
  function spread(i: number, force: number, born: number, slots?: Set<number>) {
    const { x, y } = pond.floes[i];
    waves.push({ from: i, x, y, born, force, slots, left: new Set(pond.floes.keys()) });
    waves.at(-1)!.left.delete(i);
    if (waves.length > WAVES) waves.shift();
  }

  /** A hand strikes a sheet. */
  function strike(i: number, vel: number, out: number, x: number, y: number) {
    if (early()) return;
    close(i, 0);
    send({ type: 'tap', voice: i, vel, bright: out ** 1.5 });
    pond.press(i, x, y, 2.4 * vel);
    hush();
    spread(i, vel, synth.time);
    spring = { i, next: tempo.beatAt(synth.time) + 4, bar: 0 };
  }

  pond.onBump = (a, b, speed) => {
    if (early()) return;
    const vel = clamp(0.12 + speed / 900);
    for (const i of [a, b]) {
      close(i, 0);
      send({ type: 'tap', voice: i, vel: vel * (i === a ? 1 : 0.8), bright: 0.55 });
    }
    const [p, q] = [pond.floes[a], pond.floes[b]];
    pond.press(a, q.x, q.y, vel);
    pond.press(b, p.x, p.y, vel);
  };

  /** Plays the waves that arrive before `until`. */
  function arrive(until: number) {
    const beat = 60 / tempo.bpm;
    if (settings.swellOn && spring && !holding() && spring.i < pond.floes.length) {
      // Bars that went by while it was paused are gone.
      const late = tempo.beatAt(synth.time) - spring.next;
      if (late > 0) spring.next += 4 * Math.ceil(late / 4);
      const at = tempo.timeAt(spring.next);
      if (at < until) {
        // No two the same: they come and go over several bars.
        const force = 0.3 + 0.16 * Math.sin(spring.bar * 1.1) + 0.12 * Math.random();
        send({ type: 'tap', voice: spring.i, vel: force, bright: 0.15, soft: true, source: 1, at });
        const { x, y } = pond.floes[spring.i];
        dips.push({ at, i: spring.i, x, y: y + 20, force });
        spread(spring.i, force * 1.6, at, new Set());
        spring.next += 4;
        spring.bar++;
      }
    }
    for (const [key, { press, timbre = 0.4 }] of pressed) if (press) send({ type: 'rub', voice: keys.get(key)!, speed: press, bright: timbre });
    for (const w of waves)
      for (const i of w.left) {
        const f = pond.floes[i];
        let beats = Math.max(0.12, (Math.hypot(f.x - w.x, f.y - w.y) - f.r * 0.5) / pace());
        let slot = Math.max(1, Math.round(beats * 4));
        // Two at once would be a chord; the second waits for the next sixteenth.
        if (w.slots?.has(slot)) slot++;
        if (w.slots) beats = slot / 4;
        const at = w.born + beats * beat;
        if (at >= until) continue;
        w.slots?.add(slot);
        w.left.delete(i);
        const vel = w.force * fade(beats) * settings.answer * 1.5;
        if (vel < 0.03) continue;
        // Close by it is a tap; far off, only a swell.
        if (!resting(i)) send({ type: 'tap', voice: i, vel: Math.min(0.7, vel), bright: 0.2, soft: beats > 1.1 || vel < 0.2, source: 1, at });
        if (closed[i] && !resting(i)) close(i, 0);
        dips.push({ at, i, x: w.x, y: w.y, force: 0.4 + vel });
      }
  }

  // ---- Hands ----

  const holding = () => [...hands.values()].some((h) => h.kind === 'ice' || (!h.gone && clock() - h.from > REST));
  /** Whether a still hand is keeping this sheet from ringing. */
  const resting = (i: number) => [...hands.values()].some((h) => h.kind === 'ice' && h.on === i && clock() - h.moved > REST);
  let hover: { i: number; out: number } | undefined;

  const showCursor = () => {
    const busy = [...hands.values()][0];
    canvas.dataset.cursor = busy ? (busy.kind === 'ice' ? 'rub' : 'push') : hover ? 'ice' : 'water';
  };

  canvas.onpointerdown = (e) => {
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    const [x, y, now] = [e.clientX, e.clientY, clock()];
    const on = pond.at(x, y);
    hands.set(e.pointerId, { kind: on ? 'ice' : 'water', x, y, vx: 0, vy: 0, speed: 0, on: on?.i, out: on?.out ?? 0, from: now, moved: now, rubbing: false, gone: false });
    // Real pressure only: a mouse reports a constant 0.5.
    if (on) strike(on.i, e.pointerType === 'pen' ? 0.25 + 0.75 * e.pressure : 0.62, on.out, x, y);
    hover = undefined;
    showCursor();
    shell.touched();
  };
  canvas.onpointermove = (e) => {
    const h = hands.get(e.pointerId);
    const now = clock();
    if (!h) {
      hover = e.pointerType === 'touch' ? undefined : pond.at(e.clientX, e.clientY);
      showCursor();
      return;
    }
    const dt = Math.max(0.004, now - h.moved);
    const [dx, dy] = [e.clientX - h.x, e.clientY - h.y];
    const far = Math.hypot(dx, dy);
    if (!far) return;
    const ease = 1 - Math.exp(-dt / 0.03);
    h.vx += (dx / dt - h.vx) * ease;
    h.vy += (dy / dt - h.vy) * ease;
    h.x = e.clientX;
    h.y = e.clientY;
    h.moved = now;
    h.gone ||= Math.hypot(h.vx, h.vy) > 60;
    if (h.kind === 'ice') rub(h);
  };
  const lift = (e: PointerEvent) => {
    const h = hands.get(e.pointerId);
    if (!h) return;
    hands.delete(e.pointerId);
    if (h.kind === 'ice' && h.on !== undefined) close(h.on, 0);
    if (h.kind === 'water') pond.floes.forEach((_, i) => close(i, 0));
    showCursor();
  };
  canvas.onpointerup = lift;
  canvas.onpointercancel = lift;
  canvas.onpointerleave = () => (hover = undefined);
  canvas.oncontextmenu = (e) => e.preventDefault();

  /** Feeds the sheet under a moving hand. */
  function rub(h: Hand) {
    const on = pond.at(h.x, h.y);
    if (h.on !== undefined && h.on !== on?.i) close(h.on, 0);
    h.on = on?.i;
    if (!on) return;
    h.out = on.out;
    h.speed = clamp(Math.hypot(h.vx, h.vy) / 1100) ** 0.62;
    if (h.speed < 0.06) return;
    // What you are rubbing sings alone.
    if (!h.rubbing && clock() - h.from > 0.1) {
      h.rubbing = true;
      hush();
    }
    close(on.i, 0);
    send({ type: 'rub', voice: on.i, speed: h.speed, bright: on.out });
    // The note that is being sung is the one that will be repeated.
    spring = { i: on.i, next: tempo.beatAt(synth.time) + 4, bar: 0 };
  }

  // ---- Keys ----

  /** Keys held, and the voice each one plays. */
  const keys = new Map<string, number>();
  /** How hard held keys are pressed. A keyboard only reports changes, and ice needs rubbing all the time. */
  const pressed = new Map<string, { press?: number; timbre?: number }>();
  const forget = () => {
    keys.clear();
    pressed.clear();
    sustained.clear();
  };
  const sustained = new Set<number>();
  let pedal = false;
  const shift = { col: 0, row: 0 };
  /** What each spare voice last played, and when. */
  const spares = Array.from({ length: VOICES - SHEETS }, () => ({ pitch: -1, at: -1 }));
  function play(key: string, pitch: number, vel: number) {
    let voice = notes.findIndex((n) => Math.abs(n.pitch - pitch) < 0.5);
    if (voice >= 0) {
      const { x, y, r } = pond.floes[voice];
      strike(voice, vel, 0.35, x, y + r * 0.3);
    } else {
      let k = spares.findIndex((s) => s.pitch === pitch);
      if (k < 0) {
        // The one used longest ago, and one that nothing holds if there is any.
        const held = new Set([...keys.values(), ...sustained]);
        const age = (j: number) => spares[j].at + (held.has(SHEETS + j) ? 1e9 : 0);
        k = [...spares.keys()].reduce((a, b) => (age(a) <= age(b) ? a : b));
      }
      spares[k] = { pitch, at: clock() };
      voice = SHEETS + k;
      places.xs[voice] = clamp((pitch - 24) / 84);
      pushPlaces();
      close(voice, 0);
      send({ type: 'tap', voice, vel, bright: 0.25, pitch });
    }
    keys.set(key, voice);
    sustained.delete(voice);
  }
  const letUp = (voice: number) => {
    if (![...keys.values()].includes(voice)) close(voice, LIFTED);
  };

  // ---- Settings ----

  let sized = { width: 1, height: 1 };
  function layout() {
    const { width, height } = sized;
    scene.resize(width, height);
    pond.resize(width, height, width < 700 ? 64 : 66, height - (width < 700 && !shell.watching() ? 84 : 46));
    pushPlaces();
  }
  const swellButton = document.getElementById('swell')!;
  const syncButtons = () => swellButton.setAttribute('aria-pressed', String(settings.swellOn));
  swellButton.onclick = () => {
    settings.swellOn = !settings.swellOn;
    if (!settings.swellOn) hush();
    save(STORE, settings);
    syncButtons();
  };
  document.getElementById('tidy')!.onclick = () => {
    pond.tidy();
    pushPlaces();
  };

  let written = 0;
  return {
    settings, store: STORE, groups: GROUPS, scope,
    changed(which) {
      if (!which || which === 'sheets') {
        if (pond.floes.length !== settings.sheets) {
          hush();
          spring = undefined;
          hover = undefined;
          hands.clear();
          dips = [];
          forget();
          pond.fill(settings.sheets);
          pushPlaces();
        }
        syncButtons();
      }
      if (!which || ['key', 'scale', 'octave', 'sheets', 'temperament', 'names'].includes(which)) tune();
      pushSound();
    },
    hint: () => ({ mouse: 'Rub the ice to make it sing. Tap it to send a wave.', touch: 'Rub the ice to make it sing. Tap it to send a wave.' }),
    reset() {
      Object.assign(settings, DEFAULTS);
      Object.assign(shift, { col: 0, row: 0 });
      pond.tidy();
    },
    wake() {
      open();
      tune();
      pushSound();
      pushPlaces();
      scope.show([], { mute: false, solo: false }, [1, 1]);
    },
    layout(width, height) {
      sized = { width, height };
      layout();
    },
    play: arrive,
    keys: {
      note: (key, midi, vel) => play(key, tuning.tune(midi), vel),
      place(key, col, row, vel) {
        play(key, tuning.note(Math.max(0, col + shift.col + (row + shift.row) * tuning.size)).pitch, vel);
      },
      shift(cols, rows) {
        shift.col = Math.max(0, Math.min(tuning.size - 1, shift.col + cols));
        shift.row = Math.max(0, Math.min(4, shift.row + rows));
      },
      up(key) {
        const voice = keys.get(key);
        if (voice === undefined) return;
        keys.delete(key);
        pressed.delete(key);
        if (pedal) sustained.add(voice);
        else letUp(voice);
      },
      shape(key, change) {
        if (keys.has(key)) pressed.set(key, { ...pressed.get(key), ...change });
      },
      bend(semitones) {
        wheel = semitones;
        pushSound();
      },
      setPedal(on) {
        pedal = on;
        if (on) return;
        for (const v of sustained) letUp(v);
        sustained.clear();
      },
      silence() {
        forget();
        synth.send({ type: 'panic' });
        open();
      },
      release(which = () => true) {
        for (const key of [...keys.keys()]) if (which(key)) this.up(key);
        if (which('pedal')) this.setPedal(false);
      },
    },
    draw(dt, now) {
      const heard = synth.time - synth.latency;
      // Everything goes quiet while a hand rests on open water.
      const quiet = [...hands.values()].some((h) => h.kind === 'water' && !h.gone && now - h.from > REST);
      if (quiet && closed[0] < 1) hush();
      for (const h of hands.values()) {
        const still = now - h.moved;
        if (still > 0.05) {
          const ease = Math.exp(-dt / 0.06);
          h.vx *= ease;
          h.vy *= ease;
          h.speed *= ease;
        } else if (h.kind === 'ice' && h.on !== undefined && h.speed > 0.06) {
          // Moving steadily but between two reports of it.
          send({ type: 'rub', voice: h.on, speed: h.speed, bright: h.out });
        }
        if (h.kind !== 'ice' || h.on === undefined) continue;
        const f = pond.floes[h.on];
        // A hand drags the sheet a little way with it, and leans on it.
        f.vx += h.vx * dt * 0.22;
        f.vy += h.vy * dt * 0.22;
        pond.press(h.on, h.x, h.y, dt * 5);
        if (still > REST) close(h.on, clamp((still - REST) * 2.5));
      }
      if (quiet) for (let i = 0; i < VOICES; i++) close(i, 1);

      const pushes = [...hands.values()].filter((h) => h.kind === 'water').map((h) => ({ x: h.x, y: h.y, r: 20, vx: h.vx, vy: h.vy }));
      pond.step(dt, pushes, calm ? 0 : settings.swellOn && spring ? 10 : 4);
      dips = dips.filter((d) => {
        if (d.at > heard) return true;
        // Nothing is drawn in a hidden tab; what was missed there stays missed.
        if (heard - d.at < 0.3) pond.press(d.i, d.x, d.y, -1.5 * d.force);
        return false;
      });

      const speed = (pace() * tempo.bpm) / 60;
      const rings: Ring[] = waves.map((w) => {
        const far = Math.max(0, (heard - w.born) * speed);
        const cut = w.ended === undefined ? 1 : Math.exp((w.ended - heard) * 5);
        return { x: w.x, y: w.y, far, force: heard < w.born ? 0 : cut * Math.min(1, w.force * 1.5) * Math.min(1, far / 30) * Math.exp((-0.5 * far) / pace()) };
      });
      waves = waves.filter((w, i) => heard < w.born + 0.5 || rings[i].force > 0.01);

      const lit = new Set([...hands.values()].flatMap((h) => (h.on === undefined ? [] : [h.on])));
      if (hover) lit.add(hover.i);
      const touches: Touch[] = [...hands.values()].slice(0, HANDS).filter((h) => h.kind === 'water' || h.on !== undefined).map((h) => ({ x: h.x, y: h.y, ice: h.kind === 'ice', speed: h.speed }));
      scene.draw(dt, now, pond, synth.detail, lit, notes.map((n) => n.tonic), rings, touches);

      if (settings.names !== 'none')
        pond.floes.forEach((f, i) => {
          marks[i].style.transform = `translate(${f.x.toFixed(1)}px, ${f.y.toFixed(1)}px) translate(-50%, -50%)`;
          marks[i].style.setProperty('--lit', scene.glow(i).toFixed(2));
        });
      // The sound follows the sheets about, but not sixty times a second.
      if (now - written > 0.1) {
        written = now;
        pushPlaces();
      }
    },
    readout() {
      const at = [...hands.values()].filter((h) => h.on !== undefined).at(-1)?.on ?? [...keys.values()].at(-1) ?? hover?.i;
      if (at === undefined) return '';
      return tuning.spell(at < SHEETS ? notes[at].pitch : spares[at - SHEETS].pitch);
    },
    letGo() {
      for (const h of hands.values()) if (h.on !== undefined) close(h.on, 0);
      hands.clear();
      hover = undefined;
      showCursor();
    },
    stop() {
      hands.clear();
      hush();
      waves = [];
      dips = [];
      spring = undefined;
      this.keys.silence();
      showCursor();
    },
  };
}
