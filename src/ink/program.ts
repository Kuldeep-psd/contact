import { mixed, num, obj, short, slotted, whole } from '../arrangement';
import { calm, narrow } from '../device';
import type { Program, Shell } from '../program';
import { Scope, TRAIL_COLOURS } from '../scope';
import { load, save } from '../settings';
import { at, below, shown, STAGE, view } from '../stage';
import { SOURCES } from '../synth/instrument';
import { Timeline, type Kept } from '../timeline';
import { Tuning } from '../tuning';
import { TONES, type InkEvent, type Lie } from './events';
import { Scene, type Ring } from './scene';
import { DEFAULTS, GROUPS, STORE } from './settings';
import { RINGS } from './shaders';
import { INKS, SPECKS, Water } from './water';

const canvas = document.querySelector<HTMLCanvasElement>('#ink canvas')!;
const labels = document.querySelector<HTMLElement>('#ink .names')!;
const inksEl = document.getElementById('inks')!;

/** One colour in the water, and its tone. Its slot is also which of the engine's tones it is. */
interface Ink extends Kept {
  id: number;
  /** Where across it was dropped, which is its note. */
  u: number;
  pitch: number;
  /** A hand is still on it. */
  held: boolean;
}
/** A hand on the water. Until it has stayed or moved, nobody knows which it will do. */
interface Hand {
  x: number;
  y: number;
  from: { x: number; y: number };
  /** Where in the window it came down. */
  down: { x: number; y: number };
  /** Where the water was last pushed from. */
  last: { x: number; y: number };
  at: number;
  does: 'nothing yet' | 'stir' | 'pour' | 'sound';
  keep: boolean;
  ink?: Ink;
  tone?: number;
  pitch: number;
  speed: number;
  /** Ink it has not poured yet, kept back until it is worth a speck. */
  owed: number;
}

/** Seconds a hand must stay to be pouring, and how far it may wander meanwhile. */
const STAY = 0.11;
const TAP = 8;
/** What a tap leaves, and how much more comes each second while you stay: parts of all an ink can be. */
const TAPPED = 0.34;
const POURS = 0.3;
/** How loud the drips are. */
const DRIP = 0.55;
const CELLS = narrow ? 80 : 112;
/** The colour each ink leaves when light goes through it. They go with their tracks in the Sound panel. */
const COLOURS = ['#2566d8', '#e8581a', '#0fa274', '#eaa60a', '#7457e0', '#e0407f', '#0d7a30', '#e8524e'];
const colour = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
const clamp = (x: number) => Math.max(0, Math.min(1, x));

/** A dish of water. Drops of ink in it go on sounding, and stirring them together makes one sound of them. */
export function ink(shell: Shell): Program {
  const { synth, tempo, clock } = shell;
  const settings = load(STORE, DEFAULTS);
  const water = new Water(STAGE.width, STAGE.height, CELLS);
  const scene = new Scene(canvas, COLOURS.map(colour));
  const hands = new Map<number, Hand>();
  const inks: Ink[] = [];

  let tuning: Tuning;
  let columns = 1;
  let marks: HTMLElement[] = [];
  const tune = () => {
    try {
      tuning = new Tuning(settings);
    } catch {
      Object.assign(settings, { key: DEFAULTS.key, scale: DEFAULTS.scale });
      tuning = new Tuning(settings);
    }
    columns = narrow ? Math.max(8, tuning.size + 1) : tuning.size * 2 + 1;
    marks = settings.names === 'none' ? [] : Array.from({ length: columns }, (_, i) => {
      const { name, tonic } = tuning.note(i);
      return Object.assign(document.createElement('span'), { textContent: name, className: tonic ? 'tonic' : '' });
    });
    labels.replaceChildren(...marks);
  };
  const pitchAt = (u: number) => tuning.note(Math.min(columns - 1, Math.floor(clamp(u) * columns))).pitch;

  // ---- Sound ----

  /** Before the sound has started, only the press that is starting it may play. */
  const early = () => !synth.running && clock() - shell.woken() > 1;
  const send = (e: InkEvent) => {
    if (!early()) synth.send(e);
  };
  let ids = 0;
  let wheel = 0;
  const pushSound = () => {
    const { tone, blend, space, volume, a4, bpm } = settings;
    synth.send({ type: 'params', values: { tone, blend, space, volume, bend: wheel + 12 * Math.log2(a4 / 440) } });
    tempo.set(bpm, synth.time);
  };
  /** When each tone that passes was let go, or Infinity while something holds it. They come after those of the inks. */
  const freed = new Float64Array(TONES - INKS);
  function take() {
    if (freed.every((t) => t === Infinity)) {
      // The one held longest makes way, and what held it has nothing left to let go of.
      const [oldest] = [...sustained, ...[...keys.values(), ...falling, ...hands.values()].flatMap(({ tone }) => tone ?? [])];
      sustained.delete(oldest);
      for (const [key, n] of keys) if (n.tone === oldest) keys.delete(key);
      for (const h of hands.values()) if (h.tone === oldest) h.tone = undefined;
      const drop = falling.findIndex((f) => f.tone === oldest);
      if (drop >= 0) falling.splice(drop, 1);
      release(oldest);
    }
    let free = 0;
    for (let i = 1; i < freed.length; i++) if (freed[i] < freed[free]) free = i;
    freed[free] = Infinity;
    return INKS + free;
  }
  const release = (tone: number) => {
    // Said even when a press would not be, so that nothing is left sounding.
    synth.send({ type: 'let', tone });
    if (tone >= INKS) freed[tone - INKS] = clock();
  };

  const timeline = new Timeline(tempo, (pitch) => tuning.describe(pitch).name);
  const scope = new Scope<Ink>(synth, timeline, {
    layers: ['Body', 'Blend', 'Stir', 'Room'],
    values: (s) => [`${s.tones} ${s.tones === 1 ? 'tone' : 'tones'}`, `${Math.round(s.mixed * 100)}% mixed`, s.stirred < 0.02 ? 'still' : `${Math.round(s.stirred * 100)}% rough`, `${s.reverb.toFixed(1)} s`],
    other: 'Drip', kept: 'Ink',
    wave: '#7fa8c9', whole: '#dceaf2', panel: '#131c25', grid: '#22303d', bars: '#36516a', faint: '#8ea3b5', text: '#edf3f7',
  });

  // ---- The inks ----

  /** Who gets through: those soloed if there are any, otherwise those not muted. You always do. */
  const gains = Array<number>(SOURCES).fill(1);
  const signs = new Map<Ink, { el: HTMLButtonElement; x: number; y: number }>();
  const drip = { mute: false, solo: false };
  let pointed: Ink | undefined;
  const lies: Lie[] = Array.from({ length: INKS }, () => ({ amount: 0, x: 0.5, high: 0.5, spread: 0, flow: 0 }));
  /** `fresh` is an ink whose tone has not begun. A level sent now would be for the one it follows. */
  function show(fresh?: Ink) {
    const soloing = drip.solo || inks.some((i) => i.solo);
    gains[1] = +(soloing ? drip.solo : !drip.mute);
    for (const i of inks) {
      gains[i.slot + 2] = +(soloing ? i.solo : !i.mute);
      if (i !== fresh) synth.send({ type: 'level', tone: i.slot, level: i.held ? 1 : gains[i.slot + 2] });
    }
    for (const [i, { el }] of signs)
      if (!inks.includes(i)) {
        el.remove();
        signs.delete(i);
        if (pointed === i) pointed = undefined;
      }
    for (const i of inks) {
      if (signs.has(i)) continue;
      const el = Object.assign(document.createElement('button'), { type: 'button', title: `Remove ink ${i.slot + 1}`, ariaLabel: `Remove ink ${i.slot + 1}` });
      el.append(String(i.slot + 1), Object.assign(document.createElement('span'), { textContent: '×' }));
      el.style.setProperty('--trail', TRAIL_COLOURS[i.slot]);
      el.onclick = () => wash(i);
      el.onpointerenter = () => (pointed = i);
      el.onpointerleave = () => (pointed = undefined);
      signs.set(i, { el, x: i.u * view.width, y: -1 });
      inksEl.append(el);
    }
    scope.show(inks, settings.dripOn ? drip : null, gains);
  }
  /** Says all of an ink's tone to the engine, which begins it or, if it sounds already, only hands it over. */
  const sing = (i: Ink) => synth.send({ type: 'tone', tone: i.slot, id: i.id, pitch: i.pitch, source: i.held ? 0 : i.slot + 2, level: i.held ? 1 : gains[i.slot + 2], ...lies[i.slot] });
  function wash(i: Ink) {
    release(i.slot);
    water.clear(i.slot);
    inks.splice(inks.indexOf(i), 1);
    for (const h of hands.values()) if (h.ink === i) Object.assign(h, { ink: undefined, does: 'stir' });
    show();
  }
  /** A new ink where a hand is. The oldest makes way if there are too many. */
  function drop(u: number, v: number, held: boolean) {
    if (inks.length === INKS) wash(inks[0]);
    let slot = 0;
    while (inks.some((i) => i.slot === slot)) slot++;
    water.clear(slot);
    water.inks[slot].anew = true;
    const i: Ink = { slot, id: ++ids, u, pitch: pitchAt(u), held, mute: false, solo: false, start: tempo.beatAt(synth.time), beats: 4 };
    inks.push(i);
    water.pour(slot, u, v, 0.12);
    water.well(u, v, 0.7);
    lies[slot] = water.lie(slot);
    show(i);
    sing(i);
    return i;
  }
  scope.onMix = (what, i) => {
    const track = i ?? drip;
    const on = !track[what];
    track.mute = track.solo = false;
    track[what] = on;
    show();
  };
  scope.onPoint = (i) => (pointed = i);

  // ---- The water ----

  const rings: Ring[] = [];
  const ring = (x: number, y: number, force: number) => {
    rings.unshift({ x, y, far: 0, force });
    rings.length = Math.min(rings.length, RINGS);
  };
  let moved = clock();
  let mixedAt = 0;
  let dripped: number | undefined;
  let drops = 0;
  const falling: { tone: number; till: number }[] = [];

  /** A clear drop falls in time, with a soft note out of what is in the water, and pushes the ink aside. */
  function dripping(now: number) {
    const count = Math.floor(tempo.beatAt(now) / settings.every);
    if (count === dripped) return;
    const first = dripped === undefined;
    dripped = count;
    if (first) return;
    drops++;
    // Somewhere new each time, and often into the ink.
    let [u, v] = [0.08 + 0.84 * ((drops * 0.618) % 1), 0.16 + 0.66 * ((drops * 0.755) % 1)];
    const into = inks[drops % (inks.length + 1)];
    if (into) {
      const { count: n, x, y } = water.inks[into.slot];
      const k = Math.floor(((drops * 0.39) % 1) * n);
      [u, v] = [x[k] / water.width, y[k] / water.height];
    }
    water.well(u, v, 0.75, true);
    ring(u * STAGE.width, v * STAGE.height, 1);
    let pitch = into?.pitch ?? pitchAt(u);
    while (pitch < 67) pitch += 12;
    while (pitch > 86) pitch -= 12;
    const free = freed.findIndex((t) => t < clock() - 1.2);
    if (free < 0) return;
    const tone = INKS + free;
    freed[free] = Infinity;
    send({ type: 'tone', tone, id: ++ids, pitch, source: 1, level: DRIP * gains[1], amount: 0.5, x: u, high: 0.55, spread: 0.06, flow: 0 });
    falling.push({ tone, till: clock() + 0.09 });
  }

  /** Runs the water on to this moment, and tells the engine how every ink lies in it. */
  function advance() {
    const now = clock();
    const dt = Math.min(0.1, now - moved);
    moved = now;
    if (settings.dripOn && synth.running) dripping(synth.time);
    while (falling.length && falling[0].till < now) release(falling.shift()!.tone);
    for (const h of hands.values()) {
      if (h.does === 'nothing yet' && now - h.at > STAY) settle(h);
      const [u, v] = [h.x / STAGE.width, h.y / STAGE.height];
      if (h.does === 'pour' && h.ink) water.pour(h.ink.slot, u, v, Math.max(0, pouring(h, dt)), 1.3);
      const [dx, dy] = [(h.x - h.last.x) / STAGE.width, (h.y - h.last.y) / STAGE.height];
      if (dt > 0 && (dx || dy)) {
        const steps = Math.min(12, Math.ceil(Math.hypot(dx * water.width, dy * water.height) / 2));
        // A hand that lays ink down does not stir it up as well.
        const part = h.does === 'pour' ? 0.35 : 1;
        for (let k = 1; k <= steps; k++) water.stir(h.last.x / STAGE.width + (dx * k) / steps, h.last.y / STAGE.height + (dy * k) / steps, (dx / dt) * part, (dy / dt) * part, dt);
      }
      h.speed += (Math.hypot(dx, dy) / Math.max(dt, 0.005) - h.speed) * Math.min(1, dt * 12);
      h.last = { x: h.x, y: h.y };
      if (h.tone !== undefined) send({ type: 'lie', tone: h.tone, amount: 0.6, x: clamp(u), high: clamp(1 - v), spread: 0.15, flow: clamp(h.speed / 2.5) });
    }
    water.move(dt, calm ? 0 : settings.current);
    for (const i of inks) lies[i.slot] = water.lie(i.slot);
  }
  /** How much ink comes in this time. */
  function pouring(h: Hand, dt: number) {
    h.owed += dt * POURS * (h.speed > 0.03 ? 1.3 : 1);
    const much = h.owed > 0.008 ? h.owed : 0;
    h.owed -= much;
    return much;
  }
  function tell() {
    for (const i of inks) synth.send({ type: 'lie', tone: i.slot, ...lies[i.slot] });
    if (clock() - mixedAt < 0.09) return;
    mixedAt = clock();
    const values = new Float32Array(TONES * TONES);
    if (inks.length > 1) {
      water.sort();
      for (const a of inks) for (const b of inks) if (a.slot < b.slot) values[a.slot * TONES + b.slot] = values[b.slot * TONES + a.slot] = water.mixed(a.slot, b.slot);
    }
    synth.send({ type: 'mix', values });
  }

  // ---- Hands ----

  let hover: number | undefined;
  const showCursor = () => (canvas.dataset.cursor = [...hands.values()].some((h) => h.does === 'stir') ? 'stir' : hands.size ? 'pour' : 'open');
  /** It has stayed where it came down, or was only a tap: ink, or a tone for as long as it stays. */
  function settle(h: Hand) {
    const [u, v] = [h.from.x / STAGE.width, h.from.y / STAGE.height];
    if (h.keep) {
      h.does = 'pour';
      h.ink = drop(u, v, true);
    } else {
      h.does = 'sound';
      h.tone = take();
      send({ type: 'tone', tone: h.tone, id: ++ids, pitch: h.pitch, x: clamp(u), amount: 0.6, high: clamp(1 - v), spread: 0.15, flow: 0, level: 1 });
    }
    showCursor();
  }
  canvas.onpointerdown = (e) => {
    if (e.button !== 0 || early()) return;
    canvas.setPointerCapture(e.pointerId);
    const p = at(e);
    hands.set(e.pointerId, { ...p, from: p, down: { x: e.clientX, y: e.clientY }, last: p, at: clock(), does: 'nothing yet', keep: settings.inkOn !== e.shiftKey, pitch: pitchAt(p.x / STAGE.width), speed: 0, owed: 0 });
    ring(p.x, p.y, 0.8);
    showCursor();
    shell.touched();
  };
  canvas.onpointermove = (e) => {
    const h = hands.get(e.pointerId);
    if (e.pointerType !== 'touch' || h) hover = e.clientX / view.width;
    if (!h) return;
    Object.assign(h, at(e));
    if (h.does === 'nothing yet' && Math.hypot(e.clientX - h.down.x, e.clientY - h.down.y) > TAP) {
      h.does = 'stir';
      showCursor();
    }
  };
  const lift = (e: PointerEvent) => {
    const h = hands.get(e.pointerId);
    if (!h) return;
    if (h.does === 'nothing yet' && e.type === 'pointerup') settle(h);
    // The system took the touch away.
    if (h.ink && e.type !== 'pointerup') wash(h.ink);
    hands.delete(e.pointerId);
    letUp(h);
    if (e.pointerType === 'touch') hover = undefined;
    showCursor();
  };
  function letUp(h: Hand) {
    if (h.tone !== undefined) release(h.tone);
    const { ink: i } = h;
    if (!i) return;
    const more = TAPPED - water.inks[i.slot].count / SPECKS;
    if (more > 0) {
      water.pour(i.slot, h.x / STAGE.width, h.y / STAGE.height, more);
      water.well(h.x / STAGE.width, h.y / STAGE.height, 0.5);
    }
    i.held = false;
    lies[i.slot] = water.lie(i.slot);
    sing(i);
    show();
  }
  canvas.onpointerup = lift;
  canvas.onpointercancel = lift;
  canvas.onpointerleave = () => (hover = undefined);
  canvas.oncontextmenu = (e) => e.preventDefault();

  // ---- Keys ----

  interface Note { tone: number; pitch: number; lie: Lie }
  const keys = new Map<string, Note>();
  const sustained = new Set<number>();
  let pedal = false;
  const shift = { col: 0, row: 0 };
  function play(key: string, pitch: number, vel: number, u: number) {
    const old = keys.get(key);
    if (old) release(old.tone);
    const tone = take();
    const lie = { amount: 0.25 + 0.6 * vel, x: u, high: 0.5, spread: 0.2, flow: 0 };
    keys.set(key, { tone, pitch, lie });
    send({ type: 'tone', tone, id: ++ids, pitch, level: 1, ...lie });
    water.well(u, 0.5, 0.3 + vel * 0.4, true);
    ring(u * STAGE.width, STAGE.height / 2, 0.4 + vel * 0.6);
  }

  const inkButton = document.getElementById('inking')!;
  const dripButton = document.getElementById('drip')!;
  const syncButtons = () => {
    inkButton.setAttribute('aria-pressed', String(settings.inkOn));
    dripButton.setAttribute('aria-pressed', String(settings.dripOn));
    shell.renamed();
  };
  inkButton.onclick = () => {
    settings.inkOn = !settings.inkOn;
    save(STORE, settings);
    syncButtons();
  };
  const setDrip = (on: boolean) => {
    settings.dripOn = on;
    dripped = undefined;
    if (!on) drip.mute = drip.solo = false;
    save(STORE, settings);
    syncButtons();
    show();
  };
  dripButton.onclick = () => setDrip(!settings.dripOn);
  const empty = () => {
    for (const i of [...inks]) wash(i);
  };
  document.getElementById('wash')!.onclick = empty;

  /** Two to begin with, so that there is something to stir. */
  let begun = false;
  const begin = () => {
    begun = true;
    for (const [u, v] of [[0.32, 0.42], [0.6, 0.56]]) {
      const { slot } = drop(u, v, false);
      water.pour(slot, u, v, 0.5);
      water.well(u, v, 1);
    }
  };

  return {
    settings, defaults: DEFAULTS, store: STORE, groups: GROUPS, scope, settles: 0,
    changed(which) {
      if (!which || ['key', 'scale', 'octave', 'temperament', 'names'].includes(which)) {
        tune();
        for (const i of inks) {
          const pitch = pitchAt(i.u);
          if (pitch === i.pitch) continue;
          Object.assign(i, { pitch, id: ++ids });
          sing(i);
        }
      }
      if (!which || which === 'every') dripped = undefined;
      if (!begun) begin();
      show();
      syncButtons();
      pushSound();
    },
    hint() {
      const text = `Press on the water to ${settings.inkOn ? 'drop ink' : 'sound a note'}. Drag to stir.`;
      return { mouse: text, touch: text };
    },
    reset() {
      Object.assign(settings, DEFAULTS);
      Object.assign(shift, { col: 0, row: 0 });
      begun = false;
    },
    wake() {
      dripped = undefined;
      for (const { tone } of falling.splice(0)) release(tone);
      freed.fill(0);
      pushSound();
      show();
      inks.forEach(sing);
      // What was taken hold of before there was a sound to make begins now.
      for (const h of hands.values()) if (h.tone !== undefined) Object.assign(h, { tone: undefined, does: 'nothing yet' });
      for (const n of keys.values()) {
        freed[n.tone - INKS] = Infinity;
        synth.send({ type: 'tone', tone: n.tone, id: ++ids, pitch: n.pitch, level: 1, ...n.lie });
      }
    },
    layout: () => scene.resize(STAGE.width, STAGE.height, water),
    play() {
      advance();
      tell();
    },
    keys: {
      note: (key, midi, vel) => play(key, tuning.tune(midi), vel, clamp((midi - 30) / 66)),
      place(key, col, row, vel) {
        const i = Math.max(0, col + shift.col + (row + shift.row) * tuning.size);
        play(key, tuning.note(i).pitch, vel, ((i % columns) + 0.5) / columns);
      },
      shift(cols, rows) {
        shift.col = Math.max(0, Math.min(tuning.size - 1, shift.col + cols));
        shift.row = Math.max(0, Math.min(4, shift.row + rows));
        return { ...shift };
      },
      up(key) {
        const note = keys.get(key);
        if (!note) return;
        keys.delete(key);
        if (pedal) sustained.add(note.tone);
        else release(note.tone);
      },
      shape(key, { timbre, press }) {
        const note = keys.get(key);
        if (!note) return;
        if (timbre !== undefined) note.lie.high = timbre;
        if (press !== undefined) note.lie.flow = press * 0.6;
        send({ type: 'lie', tone: note.tone, ...note.lie });
      },
      bend(semitones) {
        wheel = semitones;
        pushSound();
      },
      setPedal(on) {
        pedal = on;
        if (on) return;
        for (const tone of sustained) release(tone);
        sustained.clear();
      },
      silence() {
        for (const { tone } of keys.values()) release(tone);
        for (const tone of sustained) release(tone);
        keys.clear();
        sustained.clear();
        // A hand that is pouring keeps hold of its ink.
        for (const [id, { tone }] of hands) {
          if (tone === undefined) continue;
          release(tone);
          hands.delete(id);
        }
      },
      release(which = () => true) {
        for (const key of [...keys.keys()]) if (which(key)) this.up(key);
        if (which('pedal')) this.setPedal(false);
      },
    },
    draw(dt, now) {
      advance();
      for (const r of rings) {
        r.far += dt * 150;
        r.force *= Math.exp(-dt * 1.7);
      }
      const keep = Array<number>(INKS).fill(0);
      const lit = Array<number>(INKS).fill(0);
      for (const i of inks) {
        keep[i.slot] = 1;
        lit[i.slot] = pointed === i ? 0.9 : pointed || !gains[i.slot + 2] ? 0 : 0.35 * lies[i.slot].flow;
      }
      scene.draw(dt, now, water, rings, keep, lit);

      // Each sign goes with its ink, and they keep out of each other's way.
      const all = [...signs];
      for (const [i, s] of all) {
        const to = lies[i.slot];
        const { x, y } = shown(to.x * STAGE.width, (1 - to.high) * STAGE.height);
        const ease = s.y < 0 ? 1 : 1 - Math.exp(-dt * 4);
        s.x += (x - s.x) * ease;
        s.y += (y - s.y) * ease;
      }
      for (let a = 0; a < all.length; a++)
        for (let b = 0; b < a; b++) {
          const [p, q] = [all[a][1], all[b][1]];
          const [dx, dy] = [(p.x - q.x) / 56, (p.y - q.y) / 38];
          const far = Math.hypot(dx, dy);
          if (far >= 1) continue;
          const push = (1 - far) / 2;
          const [nx, ny] = far > 0.01 ? [dx / far, dy / far] : [1, 0];
          p.x += nx * push * 56;
          p.y += ny * push * 38;
          q.x -= nx * push * 56;
          q.y -= ny * push * 38;
        }
      for (const [i, s] of all) {
        s.x = Math.max(30, Math.min(view.width - 30, s.x));
        s.y = Math.max(76, Math.min(view.height - below(78, 140), s.y));
        s.el.style.translate = `${s.x.toFixed(1)}px ${(s.y - 28).toFixed(1)}px`;
        s.el.classList.toggle('off', !gains[i.slot + 2]);
      }
      marks.forEach((m, i) => (m.style.transform = `translate(${(((i + 0.5) / columns) * view.width).toFixed(1)}px, ${view.height - below(70, 130)}px) translate(-50%, -50%)`));
    },
    readout() {
      const h = [...hands.values()].at(-1);
      if (h?.ink) return tuning.spell(h.ink.pitch);
      if (h?.tone !== undefined) return tuning.spell(h.pitch);
      const key = [...keys.values()].at(-1);
      if (key) return tuning.spell(key.pitch);
      return hover === undefined || h?.does === 'stir' ? '' : tuning.describe(pitchAt(hover)).name;
    },
    letGo() {
      for (const h of hands.values()) letUp(h);
      hands.clear();
      hover = undefined;
      showCursor();
    },
    stop() {
      this.keys.silence();
      hands.clear();
      empty();
      setDrip(false);
      freed.fill(0);
      synth.send({ type: 'panic' });
      showCursor();
    },
    keep: (film) => ({
      inks: inks.map(({ slot, mute, solo, u }) => {
        const { count, x, y } = water.inks[slot];
        const places = (p: Float32Array) => Array.from(p.subarray(0, count), (v) => short(v, 1));
        return { slot, mute, solo, u: short(u), x: places(x), y: places(y) };
      }),
      drip: { ...drip },
      drops,
      ...(film && { water: water.motion }),
    }),
    open(kept) {
      const { inks: saved, drip: track, drops: fallen, water: moving } = obj(kept);
      this.letGo();
      empty();
      for (const { slot, mute, solo, ...s } of slotted(saved)) {
        const d = water.inks[slot];
        const [xs, ys] = [s.x, s.y].map((p) => (Array.isArray(p) ? p.slice(0, SPECKS) : []));
        Object.assign(d, { count: Math.min(xs.length, ys.length), shown: 0, anew: true });
        for (let k = 0; k < d.count; k++) [d.x[k], d.y[k]] = [num(xs[k], 0.5, water.width - 0.5), num(ys[k], 0.5, water.height - 0.5)];
        const u = num(s.u, 0, 1, 0.5);
        const i: Ink = { slot, mute, solo, u, id: ++ids, pitch: pitchAt(u), held: false, start: tempo.beatAt(synth.time), beats: 4 };
        inks.push(i);
        lies[slot] = water.lie(slot);
      }
      // Only a film has this. It comes from here and not from a file, where numbers are never packed like that.
      const motion = moving as typeof water.motion | undefined;
      if (ArrayBuffer.isView(motion?.flow)) water.motion = motion!;
      drops = whole(fallen, 0, 1e9);
      Object.assign(drip, mixed(track));
      show();
      inks.forEach(sing);
      show();
    },
  };
}
