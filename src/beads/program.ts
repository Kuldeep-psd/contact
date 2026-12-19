import { list, num, obj, phase, short, slotted, whole } from '../arrangement';
import { film } from '../asked';
import { calm, narrow } from '../device';
import type { Program, Shell } from '../program';
import { Scope, TRAIL_COLOURS } from '../scope';
import { load, save } from '../settings';
import { at as onStage, below, shown, STAGE, view } from '../stage';
import { SOURCES } from '../synth/instrument';
import { Timeline } from '../timeline';
import { Tuning } from '../tuning';
import { MATERIALS, type BeadsEvent } from './events';
import { Fall, REST, type Bead, type Rod } from './fall';
import { MOUTH, Scene, type BeadLook } from './scene';
import { DEFAULTS, GROUPS, STORE } from './settings';
import { COLUMNS } from './shaders';
import { MOUTH_AT, SIZE, START } from './start';
import { PACES, Streams, type Stream } from './streams';

const canvas = document.querySelector<HTMLCanvasElement>('#beads canvas')!;
const labels = document.querySelector<HTMLElement>('#beads .names')!;
const streamsEl = document.getElementById('streams')!;
const off = document.getElementById('rod-off') as HTMLButtonElement;

/** What a hand has hold of. `from` is where it came down, `down` the same in the window, and `off` from there to what it holds. */
type Hand = { from: { x: number; y: number }; down: { x: number; y: number }; x: number; y: number; moved: boolean } & (
  | { has: 'nothing'; keep: boolean }
  | { has: 'rod'; rod: Rod; end: 'a' | 'b' | 'all'; was: Rod }
  | { has: 'stream'; stream: Stream; was: { x: number; y: number } }
);

/** How near counts as on it, in pixels. Fingers need more. */
const NEAR = { mouse: { mouth: 24, end: 18, rod: 12 }, touch: { mouth: 34, end: 28, rod: 20 } };
/** Pixels a press may wander and still be a tap. */
const TAP = 9;
/** Shorter than this, a rod is not one. */
const SHORT = 34;
const MOST_RODS = 24;
const MOST_BEADS = 240;
/** Pixels at the bottom that belong to buttons. */
const BELOW = narrow ? 150 : 64;
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const colour = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
const TINTS = TRAIL_COLOURS.map(colour);
/** What you drop yourself. */
const CLEAR: [number, number, number] = [0.86, 0.93, 0.95];

/** Beads that fall on rods you draw. Where one lands is its note, and the way it bounces is the beat. */
export function beads(shell: Shell): Program {
  const { synth, tempo, clock } = shell;
  const settings = load(STORE, DEFAULTS);
  const scene = new Scene(canvas);
  const fall = new Fall(STAGE.width, STAGE.height);
  const streams = new Streams(tempo);
  const hands = new Map<number, Hand>();
  let falling: Bead[] = [];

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
    columns = Math.min(COLUMNS, narrow ? Math.max(8, tuning.size + 1) : tuning.size * 2 + 1);
    const notes = Array.from({ length: columns }, (_, i) => tuning.note(i));
    scene.score(notes.map((n) => n.tonic));
    marks = settings.names === 'none' ? [] : notes.map(({ name, tonic }) => Object.assign(document.createElement('span'), { textContent: name, className: tonic ? 'tonic' : '' }));
    labels.replaceChildren(...marks);
  };
  const columnAt = (x: number) => Math.min(columns - 1, Math.floor(clamp(x / fall.width) * columns));
  /** Wood sounds an octave below glass, and metal an octave above. */
  const voiced = (pitch: number, material: number) => pitch + 12 * (material - 1);
  const pitchAt = (x: number, material: number) => voiced(tuning.note(columnAt(x)).pitch, material);
  const current = () => MATERIALS.indexOf(settings.material);

  // ---- Sound ----

  /** Before the sound has started, only the press that is starting it may play. */
  const early = () => !synth.running && clock() - shell.woken() > 1;
  let ids = 0;
  /** What lately landed beads are made of, by the number of the landing. */
  const made = new Uint8Array(1024);
  let wheel = 0;
  const pushSound = () => {
    const { tone, ring, space, volume, a4, bpm, grid } = settings;
    synth.send({ type: 'params', values: { tone, ring, space, volume, bend: wheel + 12 * Math.log2(a4 / 440) } });
    tempo.set(bpm, synth.time);
    fall.grid = { sixteenths: 1 / 4, triplets: 1 / 6, free: 0 }[grid];
  };
  /** What the picture still has to show: landings sent to the engine ahead of time. */
  let landings: { beat: number; x: number; rod?: Rod; force: number }[] = [];
  const glow = new Float32Array(COLUMNS);
  const shaken = new Map<Rod, { beat: number; force: number }>();
  function hit(x: number, pitch: number, material: number, force: number, rod?: Rod, source = 0, beat = beatNow()) {
    const time = synth.running ? tempo.timeAt(beat) : 0;
    const length = rod ? clamp(Math.hypot(rod.bx - rod.ax, rod.by - rod.ay) / (fall.width * 0.4)) : 0.5;
    if (film || !document.hidden) landings.push({ beat, x, rod, force });
    made[++ids % made.length] = material;
    const e: BeadsEvent = { type: 'hit', id: ids, time, pitch, material, speed: force, length, x: clamp(x / fall.width), source };
    if (!early()) synth.send(e);
    return ids;
  }

  const timeline = new Timeline(tempo, (pitch) => tuning.describe(pitch).name);
  const scope = new Scope<Stream>(synth, timeline, {
    layers: ['Wood', 'Glass', 'Metal', 'Room'],
    values: (s) => {
      const count = [0, 0, 0];
      for (const v of synth.voices) if (v.level > 0.002) count[made[v.id % made.length]]++;
      return [...count.map((n) => (n ? `${n} ringing` : 'silent')), `${s.reverb.toFixed(1)} s`];
    },
    other: '', kept: 'Stream',
    wave: '#c9a36a', whole: '#f0d6a2', panel: '#131a29', grid: '#232e45', bars: '#3b4c70', faint: '#93a1bd', text: '#eef1f7',
  });

  // ---- Time ----

  const opened = clock();
  /** The beat that is being heard. Before there is sound, beads fall all the same, silently. */
  const beatNow = () => tempo.beatAt(synth.running ? synth.time : clock() - opened);
  /** The same a little later, when it comes out of the speakers, which is when it is to be seen. */
  const beatHeard = () => (synth.running ? tempo.beatAt(synth.time - synth.latency) : beatNow());
  /** Forgets flights that are over, and beads that are gone. */
  function tidy(beat: number) {
    falling = falling.filter(({ flights, rest }) => {
      while (flights.length > 1 && flights[1].from <= beat) flights.shift();
      const [f] = flights;
      return rest !== undefined ? beat <= rest + REST : f.rod || flights.length > 1 || beat <= f.from + f.given;
    });
  }
  /** Drops and lands whatever is due by then. */
  function run(until: number) {
    // Here and not where they are drawn, as nothing is in a hidden page.
    tidy(beatHeard());
    streams.due(until, (s, beat) => {
      if (falling.length < MOST_BEADS) falling.push(fall.drop(s.slot + 2, s.material, SIZE[s.material], s.x, s.y, beat));
    });
    for (const b of falling) {
      for (;;) {
        const f = b.flights.at(-1)!;
        const beat = f.from + f.given;
        if (b.rest !== undefined || !f.rod || tempo.timeAt(beat) > until) break;
        const { x } = fall.at(f, beat);
        hit(x, pitchAt(x, b.material), b.material, Math.max(0.06, f.force ** 0.8), f.rod, b.source, beat);
        if (!fall.bounce(b)) break;
      }
    }
  }
  /** A rod was moved: what is in the air must find its way again. */
  const rethink = (which = (_: Bead) => true, moved?: Rod) => {
    const beat = beatNow();
    for (const b of falling) if (which(b)) fall.again(b, beat, moved);
  };

  // ---- What is kept ----

  /** Who gets through: those soloed if there are any, otherwise those not muted. You always do. */
  const gains = Array<number>(SOURCES).fill(1);
  const signs = new Map<Stream, HTMLButtonElement>();
  let pointed: Stream | undefined;
  function show() {
    const { list } = streams;
    const soloing = list.some((s) => s.solo);
    for (const s of list) {
      const gain = +(soloing ? s.solo : !s.mute);
      gains[s.slot + 2] = gain;
      synth.send({ type: 'level', source: s.slot + 2, level: gain });
    }
    for (const [s, sign] of signs)
      if (!list.includes(s)) {
        sign.remove();
        signs.delete(s);
        if (pointed === s) pointed = undefined;
      }
    for (const s of list) {
      if (signs.has(s)) continue;
      const sign = Object.assign(document.createElement('button'), { type: 'button', title: `Remove stream ${s.slot + 1}`, ariaLabel: `Remove stream ${s.slot + 1}` });
      sign.append(String(s.slot + 1), Object.assign(document.createElement('span'), { textContent: '×' }));
      sign.style.setProperty('--trail', TRAIL_COLOURS[s.slot]);
      sign.onclick = () => dry(s);
      sign.onpointerenter = () => (pointed = s);
      sign.onpointerleave = () => (pointed = undefined);
      signs.set(s, sign);
      streamsEl.append(sign);
    }
    scope.show(list, null, gains);
  }
  /** What it has in the air falls away unheard. */
  function drain(s: Stream) {
    synth.send({ type: 'cancel', source: s.slot + 2 });
    const its = (b: Bead) => b.source === s.slot + 2;
    for (const b of falling) if (its(b)) b.loose = true;
    rethink(its);
    for (const [id, h] of hands) if (h.has === 'stream' && h.stream === s) hands.delete(id);
  }
  function dry(s: Stream) {
    drain(s);
    streams.remove(s);
    show();
  }
  function pour(x: number, y: number) {
    const at = clear(x, y);
    const gone = streams.add(at.x, at.y, current(), beatNow());
    if (gone) drain(gone);
    show();
  }
  scope.onMix = (what, s) => {
    if (!s) return;
    const on = !s[what];
    s.mute = s.solo = false;
    s[what] = on;
    show();
  };
  scope.onPoint = (s) => (pointed = s);

  /** Keeps the mouth of a stream clear of the buttons. */
  const clear = (x: number, y: number) => ({ x: Math.max(26, Math.min(fall.width - 26, x)), y: Math.max(78, Math.min(Math.max(80, fall.height - BELOW), y)) });
  function remove(rod: Rod) {
    const at = fall.rods.indexOf(rod);
    if (at >= 0) fall.rods.splice(at, 1);
    if (chosen === rod) chosen = undefined;
    for (const [id, h] of hands) if (h.has === 'rod' && h.rod === rod) hands.delete(id);
    rethink();
  }

  // ---- Hands ----

  /** The rod whose × is showing, and until when. */
  let chosen: Rod | undefined;
  let chosenTill = 0;
  let hover: number | undefined;
  let told = { text: '', till: 0 };
  const looks = (r: Rod) => {
    const [a, b] = [shown(r.ax, r.ay), shown(r.bx, r.by)];
    return { ax: a.x, ay: a.y, bx: b.x, by: b.y };
  };
  /** What is under a point in the window. How near that is, is how near it looks. */
  function under(x: number, y: number, touch: boolean): { stream: Stream } | { rod: Rod; end: 'a' | 'b' | 'all' } | undefined {
    const near = NEAR[touch ? 'touch' : 'mouse'];
    const nearest = <T>(all: { what: T; far: number }[], within: number) => all.filter((a) => a.far < within).sort((a, b) => a.far - b.far)[0]?.what;
    const stream = nearest(streams.list.map((s) => {
      const p = shown(s.x, s.y);
      return { what: s, far: Math.hypot(p.x - x, p.y - y) };
    }), near.mouth);
    if (stream) return { stream };
    const rods = fall.rods.map((rod) => ({ rod, ...looks(rod) }));
    const end = nearest(rods.flatMap(({ rod, ax, ay, bx, by }): { what: { rod: Rod; end: 'a' | 'b' }; far: number }[] => {
      // On a short one, some of the middle is still there to take hold of.
      const spare = Math.min(1, Math.hypot(bx - ax, by - ay) / (near.end * 4));
      return [{ what: { rod, end: 'a' }, far: Math.hypot(ax - x, ay - y) / spare }, { what: { rod, end: 'b' }, far: Math.hypot(bx - x, by - y) / spare }];
    }), near.end);
    if (end) return end;
    const rod = nearest(rods.map(({ rod, ax, ay, bx, by }) => {
      const [dx, dy] = [bx - ax, by - ay];
      const s = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy));
      return { what: rod, far: Math.hypot(ax + dx * s - x, ay + dy * s - y) };
    }), near.rod);
    return rod && { rod, end: 'all' };
  }
  const choose = (rod?: Rod) => {
    if (rod) chosen = rod;
    chosenTill = clock() + (rod ? 2.5 : 0.5);
  };
  let over: ReturnType<typeof under>;
  const showCursor = () => {
    const h = [...hands.values()].at(-1);
    canvas.dataset.cursor = h ? (h.has === 'nothing' ? 'draw' : 'hold') : !over ? 'draw' : 'stream' in over ? 'mouth' : over.end === 'all' ? 'rod' : 'end';
  };

  canvas.onpointerdown = (e) => {
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    const { x, y } = onStage(e);
    const at = under(e.clientX, e.clientY, e.pointerType === 'touch');
    const base = { from: { x, y }, down: { x: e.clientX, y: e.clientY }, x, y, moved: false };
    if (!at) hands.set(e.pointerId, { ...base, has: 'nothing', keep: settings.streamOn !== e.shiftKey });
    else if ('stream' in at) hands.set(e.pointerId, { ...base, has: 'stream', stream: at.stream, was: { x: at.stream.x, y: at.stream.y } });
    else {
      hands.set(e.pointerId, { ...base, has: 'rod', ...at, was: { ...at.rod } });
      choose(at.rod);
      // A finger on a rod strikes it.
      hit(x, pitchAt(x, current()), current(), 0.6, at.rod);
    }
    showCursor();
    shell.touched();
  };
  canvas.onpointermove = (e) => {
    const { x, y } = onStage(e);
    const h = hands.get(e.pointerId);
    if (!h) {
      if (e.pointerType === 'touch') return;
      hover = x;
      over = under(e.clientX, e.clientY, false);
      if (over && 'rod' in over) choose(over.rod);
      return showCursor();
    }
    Object.assign(h, { x, y });
    hover = x;
    const [dx, dy] = [x - h.from.x, y - h.from.y];
    h.moved ||= Math.hypot(e.clientX - h.down.x, e.clientY - h.down.y) > TAP;
    if (!h.moved) return;
    if (h.has === 'stream') return void Object.assign(h.stream, clear(h.was.x + dx, h.was.y + dy));
    let rod: Rod;
    if (h.has === 'nothing') {
      // It has set off, so it is drawing a rod.
      if (fall.rods.length >= MOST_RODS) remove(fall.rods[0]);
      rod = { ax: h.from.x, ay: h.from.y, bx: x, by: y };
      fall.rods.push(rod);
      hands.set(e.pointerId, { ...h, has: 'rod', rod, end: 'b', was: { ax: rod.ax, ay: rod.ay, bx: rod.ax, by: rod.ay } });
    } else {
      const { was, end } = h;
      rod = h.rod;
      if (end !== 'b') Object.assign(rod, { ax: was.ax + dx, ay: was.ay + dy });
      if (end !== 'a') Object.assign(rod, { bx: was.bx + dx, by: was.by + dy });
    }
    rethink(undefined, rod);
    showCursor();
  };
  const lift = (e: PointerEvent) => {
    const h = hands.get(e.pointerId);
    if (!h) return;
    hands.delete(e.pointerId);
    if (h.has === 'rod') {
      const { rod } = h;
      // The system took the touch away, so it goes back to what it was. A new one was nothing.
      if (e.type !== 'pointerup') {
        Object.assign(rod, h.was);
        rethink(undefined, rod);
      }
      const [cx, cy] = [(rod.ax + rod.bx) / 2, (rod.ay + rod.by) / 2];
      // Pushed together until it is nothing, or off the edge, it is gone.
      if (Math.hypot(rod.bx - rod.ax, rod.by - rod.ay) < SHORT || cx < 0 || cy < 0 || cx > fall.width || cy > fall.height) remove(rod);
      else choose(rod);
    } else if (h.has === 'stream') {
      if (!h.moved && e.type === 'pointerup') {
        streams.turn(h.stream, beatNow());
        const { beats } = h.stream;
        told = { text: beats === 0.5 ? 'Twice a beat' : beats === 1 ? 'Every beat' : `Every ${beats} beats`, till: clock() + 1.6 };
      }
    } else if (e.type === 'pointerup') {
      if (h.keep) pour(h.x, h.y);
      else if (falling.length < MOST_BEADS) falling.push(fall.drop(0, current(), SIZE[current()], h.x, h.y, beatNow()));
    }
    if (e.pointerType === 'touch') hover = undefined;
    showCursor();
  };
  canvas.onpointerup = lift;
  canvas.onpointercancel = lift;
  canvas.onpointerleave = () => {
    hover = over = undefined;
  };
  canvas.oncontextmenu = (e) => e.preventDefault();
  off.onpointerenter = () => (chosenTill = Infinity);
  off.onpointerleave = () => choose();
  off.onclick = () => chosen && remove(chosen);

  // ---- Keys ----

  /** Notes that keys are holding, and those the pedal is. */
  const keys = new Map<string, { id: number; pitch: number }>();
  const sustained = new Set<number>();
  let pedal = false;
  const shift = { col: 0, row: 0 };
  const damp = (id: number) => synth.send({ type: 'damp', id });
  const play = (key: string, pitch: number, vel: number, x: number) => void keys.set(key, { id: hit(x, pitch, current(), vel), pitch });

  const streamButton = document.getElementById('stream')!;
  const materialButton = document.getElementById('material')!;
  const syncButtons = () => {
    streamButton.setAttribute('aria-pressed', String(settings.streamOn));
    materialButton.firstChild!.textContent = settings.material[0].toUpperCase() + settings.material.slice(1);
    materialButton.dataset.material = settings.material;
    shell.renamed();
  };
  streamButton.onclick = () => {
    settings.streamOn = !settings.streamOn;
    save(STORE, settings);
    syncButtons();
  };
  materialButton.onclick = () => {
    settings.material = MATERIALS[(current() + 1) % MATERIALS.length];
    save(STORE, settings);
    syncButtons();
  };
  const empty = () => {
    for (const s of streams.list) drain(s);
    streams.list.length = 0;
    show();
  };
  document.getElementById('clear')!.onclick = () => {
    empty();
    for (const r of [...fall.rods]) remove(r);
  };
  /** What there is when it is first opened. */
  const begin = (beat: number) => {
    for (const s of streams.list) drain(s);
    streams.list.length = 0;
    streams.add(MOUTH_AT.x, MOUTH_AT.y, 1, beat);
    fall.rods = START.map((r) => ({ ...r }));
    rethink();
  };
  begin(0);

  return {
    settings, defaults: DEFAULTS, store: STORE, groups: GROUPS, scope, settles: 10,
    changed(which) {
      if (!which || ['key', 'scale', 'octave', 'temperament', 'names'].includes(which)) tune();
      pushSound();
      show();
      syncButtons();
    },
    hint() {
      const text = (press: string) => `Draw a line for beads to land on. ${press} ${settings.streamOn ? 'for another stream' : 'to drop a bead'}.`;
      return { mouse: text('Click'), touch: text('Tap') };
    },
    reset() {
      Object.assign(settings, DEFAULTS);
      Object.assign(shift, { col: 0, row: 0 });
      hands.clear();
      begin(beatNow());
    },
    wake() {
      falling = [];
      landings = [];
      streams.skip(beatNow());
      pushSound();
      show();
    },
    layout(width, height) {
      scene.resize(width, height);
    },
    play: run,
    keys: {
      note: (key, midi, vel) => play(key, tuning.tune(midi), vel, clamp((midi - 36) / 60) * fall.width),
      place(key, col, row, vel) {
        const i = Math.max(0, col + shift.col + (row + shift.row) * tuning.size);
        play(key, voiced(tuning.note(i).pitch, current()), vel, (((i % columns) + 0.5) / columns) * fall.width);
      },
      shift(cols, rows) {
        shift.col = Math.max(0, Math.min(tuning.size - 1, shift.col + cols));
        shift.row = Math.max(0, Math.min(3, shift.row + rows));
        return { ...shift };
      },
      up(key) {
        const note = keys.get(key);
        if (!note) return;
        keys.delete(key);
        if (pedal) sustained.add(note.id);
        else damp(note.id);
      },
      shape() {},
      bend(semitones) {
        wheel = semitones;
        pushSound();
      },
      setPedal(on) {
        pedal = on;
        if (on) return;
        sustained.forEach(damp);
        sustained.clear();
      },
      silence() {
        for (const { id } of keys.values()) damp(id);
        sustained.forEach(damp);
        keys.clear();
        sustained.clear();
      },
      release(which = () => true) {
        for (const key of [...keys.keys()]) if (which(key)) this.up(key);
        if (which('pedal')) this.setPedal(false);
      },
    },
    draw(dt) {
      if (!synth.running && !calm) run(clock() - opened);
      const now = clock();
      const beat = beatHeard();
      tidy(beat);

      landings = landings.filter((l) => {
        if (l.beat > beat) return true;
        glow[columnAt(l.x)] = Math.max(glow[columnAt(l.x)], 0.25 + 0.75 * l.force);
        if (l.rod) shaken.set(l.rod, { beat: l.beat, force: l.force });
        return false;
      });
      for (let i = 0; i < COLUMNS; i++) glow[i] *= Math.exp(-dt * 3.2);

      // Beads stay round, however the stage is stretched.
      const size = Math.sqrt((view.width * view.height) / (STAGE.width * STAGE.height));
      const behind: BeadLook[] = [];
      const front: BeadLook[] = [];
      const seen = (source: number) => (gains[source] ? 1 : 0.35) * (pointed && pointed.slot + 2 !== source ? 0.45 : 1);
      for (const s of streams.list) {
        const there = seen(s.slot + 2);
        behind.push({ ...shown(s.x, s.y), r: narrow ? 16 : 20, there, colour: TINTS[s.slot], kind: MOUTH });
        // The next one gathers there before it falls.
        const until = streams.next(s) - (Math.max(0, Math.floor((streams.next(s) - beat) / s.beats)) * s.beats) - beat;
        const grown = clamp(1 - until / Math.min(0.6, s.beats * 0.6));
        if (grown > 0.05) behind.push({ ...shown(s.x, s.y), r: SIZE[s.material] * size * grown ** 0.6, there, colour: TINTS[s.slot], kind: s.material });
      }
      for (const b of falling) {
        const [f] = b.flights;
        if (f.from > beat) continue;
        const { x, y } = fall.at(f, Math.min(beat, f.from + f.given));
        const lying = b.rest !== undefined && beat > b.rest ? (beat - b.rest) / REST : 0;
        // It comes out of the wall, so a rod across its mouth is in front of it until it has landed on one.
        (b.landings ? front : behind).push({ ...shown(x, y), r: b.r * size, there: seen(b.source) * (1 - lying ** 2), colour: b.source ? TINTS[b.source - 2] : CLEAR, kind: b.material });
      }

      if (now > chosenTill) chosen = undefined;
      scene.draw(dt, fall.rods.map((rod) => {
        const s = shaken.get(rod);
        const since = s ? ((beat - s.beat) * 60) / tempo.bpm : 9;
        const held = [...hands.values()].some((h) => h.has === 'rod' && h.rod === rod);
        return { ...looks(rod), hand: held ? 1 : rod === chosen ? 0.5 : 0, swing: s && since >= 0 && !calm ? 4.5 * s.force * Math.exp(-since * 7) : 0, turn: since * 95 + 1.57 };
      }), behind, front, glow);

      for (const [s, sign] of signs) {
        const { x, y } = shown(s.x, s.y);
        // Clear of its mouth, which is to be pressed as well.
        sign.style.translate = `${x.toFixed(1)}px ${(y + (y > 140 ? -78 : 22)).toFixed(1)}px`;
        sign.classList.toggle('under', y <= 140);
        sign.classList.toggle('off', !gains[s.slot + 2]);
      }
      off.hidden = !chosen || [...hands.values()].some((h) => h.moved);
      if (chosen) {
        // Beside its middle, so that both ends stay free: below if there is room, otherwise above.
        const { ax, ay, bx, by } = looks(chosen);
        const far = 48 / (Math.hypot(bx - ax, by - ay) || 1);
        const down = bx < ax ? -far : far;
        let [x, y] = [(ay - by) * down, (bx - ax) * down];
        const [mx, my] = [(ax + bx) / 2, (ay + by) / 2];
        if (my + y > view.height - below(20, 100) || mx + x < 24 || mx + x > view.width - 24) [x, y] = [-x, -y];
        // Its middle is 28 below where it is put.
        off.style.translate = `${(mx + x).toFixed(1)}px ${(my + y - 28).toFixed(1)}px`;
      }
      marks.forEach((m, i) => (m.style.transform = `translate(${(((i + 0.5) / columns) * view.width).toFixed(1)}px, ${view.height - below(70, 130)}px) translate(-50%, -50%)`));
    },
    readout(now) {
      if (now < told.till) return told.text;
      const key = [...keys.values()].at(-1);
      if (key) return tuning.spell(key.pitch);
      return hover === undefined ? '' : tuning.describe(pitchAt(hover, current())).name;
    },
    letGo() {
      hands.clear();
      hover = over = undefined;
      showCursor();
    },
    stop() {
      this.keys.silence();
      empty();
      falling = [];
      synth.send({ type: 'panic' });
      hands.clear();
      showCursor();
    },
    keep: () => ({
      material: settings.material,
      rods: fall.rods.map(({ ax, ay, bx, by }) => ({ ax: short(ax, 2), ay: short(ay, 2), bx: short(bx, 2), by: short(by, 2) })),
      streams: streams.list.map(({ slot, mute, solo, x, y, material, start, beats }) => ({ slot, mute, solo, x: short(x, 2), y: short(y, 2), material, beats, start: phase(start, beats) })),
    }),
    open(kept) {
      const { material, rods, streams: saved } = obj(kept);
      this.letGo();
      for (const s of streams.list) drain(s);
      settings.material = MATERIALS.find((m) => m === material) ?? DEFAULTS.material;
      const [w, h] = [fall.width, fall.height];
      // A line can reach a little way off the stage.
      fall.rods = list(rods, MOST_RODS).map((r) => ({ ax: num(r.ax, -w, 2 * w), ay: num(r.ay, -h, 2 * h), bx: num(r.bx, -w, 2 * w), by: num(r.by, -h, 2 * h) })).filter((r) => Math.hypot(r.bx - r.ax, r.by - r.ay) >= SHORT);
      chosen = undefined;
      streams.list.length = 0;
      for (const { slot, mute, solo, ...s } of slotted(saved)) {
        const beats = PACES.find((p) => p === s.beats) ?? PACES[0];
        streams.list.push({ slot, mute, solo, ...clear(num(s.x, 0, w), num(s.y, 0, h)), material: whole(s.material, 0, MATERIALS.length - 1), beats, start: num(s.start, 0, beats), count: 0 });
      }
      streams.skip(beatNow());
      rethink();
      syncButtons();
      show();
    },
  };
}
