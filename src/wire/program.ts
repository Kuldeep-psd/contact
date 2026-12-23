import { Note } from 'tonal';
import { list, num, obj, phase, short, slotted } from '../arrangement';
import { calm, narrow } from '../device';
import type { Program, Shell } from '../program';
import { Scope, TRAIL_COLOURS } from '../scope';
import { load, save } from '../settings';
import { even, STAGE, view } from '../stage';
import { SOURCES } from '../synth/instrument';
import { Timeline } from '../timeline';
import { Tuning } from '../tuning';
import { PULSES, STRINGS, WIRES, type WireEvent } from './events';
import { MAGNET, Scene, type MagnetLook, type PostLook, type WireLook } from './scene';
import { DEFAULTS, GROUPS, STORE } from './settings';
import { LEAST, ROOT, START, START_MAGNETS } from './start';
import { above, crossing, harmonicAt, lengthOf, Magnets, nearest, snap, type Magnet, type Wire } from './wires';

const canvas = document.querySelector<HTMLCanvasElement>('#wire canvas')!;
const labels = document.querySelector<HTMLElement>('#wire .names')!;
const signsEl = document.getElementById('magnet-signs')!;
const off = document.getElementById('wire-off') as HTMLButtonElement;

type Point = { x: number; y: number };
type Ends = { ax: number; ay: number; bx: number; by: number };
/** What a hand has hold of. `down` is where it came down in the window, `last` where it was a moment ago, on the stage. */
type Hand = { from: Point; down: Point; last: Point; at: number; x: number; y: number; moved: boolean } & (
  | { has: 'ground'; across: boolean }
  | { has: 'strum' }
  | { has: 'wire'; wire: Wire; t: number; aside: number; lifted: boolean; was: Ends }
  | { has: 'post'; wire: Wire; end: 'a' | 'b'; was: Ends }
  | { has: 'magnet'; magnet: Magnet; away: boolean }
);
/** What the picture keeps of a wire: how hard it was last plucked and when, and the way its ends are still settling. */
type Look = { kick: number; since: number; give: Ends; gave: number };

/** How near counts as on it, in pixels. Fingers need more. */
const NEAR = { mouse: { magnet: 22, post: 18, wire: 12 }, touch: { magnet: 32, post: 28, wire: 22 } };
/** Pixels a press may wander and still be a tap. */
const TAP = 9;
/** Seconds held still on a wire before it lifts, to be moved. */
const LIFT = 0.45;
/** How far a magnet can be pulled from its wire before it comes off, in stage units. */
const AWAY = narrow ? 46 : 64;
/** Pixels at the bottom of the stage that belong to buttons. */
const BELOW = narrow ? 120 : 40;
const clamp = (x: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
const colour = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
const TINTS = TRAIL_COLOURS.map(colour);
const PACES = ['Holds', 'Every beat', 'Eighths', 'Sixteenths'];

/** Steel wires you draw between posts. A wire's length is its note, a magnet on it makes it sing, and an amp makes it roar. */
export function wire(shell: Shell): Program {
  const { synth, tempo, clock } = shell;
  const settings = load(STORE, DEFAULTS);
  const scene = new Scene(canvas);
  const magnets = new Magnets(tempo);
  const hands = new Map<number, Hand>();
  const looks = new Map<Wire, Look>();
  let wires: Wire[] = [];

  /** Notes as keys play them, and the same an octave lower, which wires a little longer than the key note need. */
  let tuning: Tuning;
  let ladder: Tuning;
  const tune = () => {
    try {
      tuning = new Tuning(settings);
    } catch {
      Object.assign(settings, { key: DEFAULTS.key, scale: DEFAULTS.scale });
      tuning = new Tuning(settings);
    }
    ladder = new Tuning({ ...settings, octave: settings.octave - 1 });
    // A wire keeps its note's place in the scale: it settles at the length of the nearest note there is now.
    for (const w of wires) settle(w, snapped(w));
  };
  const snapped = (w: Ends) => snap(lengthOf(w), ROOT, ladder, LEAST);
  const lookOf = (w: Wire) => {
    let l = looks.get(w);
    if (!l) looks.set(w, (l = { kick: 0, since: 9, give: { ax: 0, ay: 0, bx: 0, by: 0 }, gave: -9 }));
    return l;
  };
  /** Sets its length to that of its note, moving the end that is not `fixed`, and shows it getting there. */
  function settle(w: Wire, { pitch, length }: { pitch: number; length: number }, fixed: 'a' | 'b' = 'a') {
    const was = { ax: w.ax, ay: w.ay, bx: w.bx, by: w.by };
    const long = lengthOf(w) || 1;
    const k = length / long;
    if (fixed === 'a') Object.assign(w, { bx: w.ax + (w.bx - w.ax) * k, by: w.ay + (w.by - w.ay) * k });
    else Object.assign(w, { ax: w.bx + (w.ax - w.bx) * k, ay: w.by + (w.ay - w.by) * k });
    const look = lookOf(w);
    look.give = { ax: was.ax - w.ax, ay: was.ay - w.ay, bx: was.bx - w.bx, by: was.by - w.by };
    look.gave = clock();
    if (w.pitch !== pitch) {
      w.pitch = pitch;
      for (const m of magnets.list) if (m.wire === w) sing(m);
    }
    say(w);
  }

  // ---- Sound ----

  /** Before the sound has started, only the press that is starting it may play. */
  const early = () => !synth.running && clock() - shell.woken() > 1;
  const send = (e: WireEvent) => synth.send(e);
  let ids = 0;
  let wheel = 0;
  const pushSound = () => {
    const { drive, tone, feedback, space, volume, a4, bpm } = settings;
    send({ type: 'params', values: { drive, tone, feedback, space, volume, bend: wheel + 12 * Math.log2(a4 / 440) } });
    tempo.set(bpm, synth.time);
  };
  /** Tells the engine a wire's note, and where it lies. */
  const say = (w: Wire) => send({ type: 'tune', string: w.slot, pitch: w.pitch, x: clamp((w.ax + w.bx) / 2 / STAGE.width) });
  function pluck(w: Wire, at: number, force: number) {
    const look = lookOf(w);
    look.kick = Math.max(look.kick * Math.exp(-look.since * 2), force);
    look.since = 0;
    if (!early()) send({ type: 'pluck', id: ++ids, string: w.slot, time: 0, force, at });
    return ids;
  }
  /** Tells the engine what a magnet does now. Pulses already sent stay: they sing whatever it holds when they come. */
  function sing(m: Magnet) {
    send({ type: 'magnet', string: m.wire.slot, harmonic: settings.singOn ? m.n : 0, id: ++ids, source: m.slot + 2, pulsed: PULSES[m.pulse] > 0 });
  }
  /** Forgets the pulses it was sent at its old pace. */
  const retime = (m: Magnet) => send({ type: 'cancel', string: m.wire.slot });

  const timeline = new Timeline(tempo, (pitch) => tuning.describe(pitch).name);
  const scope = new Scope<Magnet>(synth, timeline, {
    layers: ['Wires', 'Magnets', 'Amp', 'Room'],
    values: (s) => [
      s.ringing ? `${s.ringing} ringing` : 'silent', s.singing ? `${s.singing} singing` : 'none',
      s.heat < 0.15 ? 'clean' : s.heat < 0.4 ? 'warm' : s.heat < 0.7 ? 'driven' : 'saturated', `${s.reverb.toFixed(1)} s`,
    ],
    other: '', kept: 'Magnet',
    wave: '#b8bec6', whole: '#e9d2b0', panel: '#0d0f12', grid: '#1d2127', bars: '#3a3f47', faint: '#8d949e', text: '#eceef1',
  });

  // ---- Time ----

  const opened = clock();
  const beatNow = () => tempo.beatAt(synth.running ? synth.time : clock() - opened);
  /** Pulses sent ahead, for the picture: when each magnet last began to pull. */
  const pulled = new Map<Magnet, number>();
  let pulses: { m: Magnet; beat: number }[] = [];
  function run(until: number) {
    magnets.due(until, (m, beat, seconds) => {
      if (!settings.singOn) return;
      send({ type: 'pulse', string: m.wire.slot, time: tempo.timeAt(beat), length: seconds });
      pulses.push({ m, beat });
    });
  }

  // ---- What is kept ----

  /** Who gets through: those soloed if there are any, otherwise those not muted. You always do. */
  const gains = Array<number>(SOURCES).fill(1);
  const signs = new Map<Magnet, HTMLButtonElement>();
  let pointed: Magnet | undefined;
  function show() {
    const { list } = magnets;
    const soloing = list.some((m) => m.solo);
    for (const m of list) {
      const gain = +(soloing ? m.solo : !m.mute);
      gains[m.slot + 2] = gain;
      send({ type: 'level', source: m.slot + 2, level: gain });
    }
    for (const [m, sign] of signs)
      if (!list.includes(m)) {
        sign.remove();
        signs.delete(m);
        if (pointed === m) pointed = undefined;
      }
    for (const m of list) {
      if (signs.has(m)) continue;
      const sign = Object.assign(document.createElement('button'), { type: 'button', title: `Take magnet ${m.slot + 1} off`, ariaLabel: `Take magnet ${m.slot + 1} off` });
      sign.append(String(m.slot + 1), Object.assign(document.createElement('span'), { textContent: '×' }));
      sign.style.setProperty('--trail', TRAIL_COLOURS[m.slot]);
      sign.onclick = () => lift(m);
      sign.onpointerenter = () => (pointed = m);
      sign.onpointerleave = () => (pointed = undefined);
      signs.set(m, sign);
      signsEl.append(sign);
    }
    scope.show(list, null, gains);
  }
  function lift(m: Magnet) {
    magnets.remove(m);
    send({ type: 'magnet', string: m.wire.slot, harmonic: 0, id: ++ids, source: m.slot + 2, pulsed: false });
    for (const [id, h] of hands) if (h.has === 'magnet' && h.magnet === m) hands.delete(id);
    pulled.delete(m);
    show();
  }
  /** Puts a magnet on a wire where it was touched, or moves the one it has there. */
  function attach(w: Wire, t: number) {
    const had = magnets.list.find((m) => m.wire === w);
    if (had) {
      Object.assign(had, { at: harmonicAt(t).t, n: harmonicAt(t).n });
      sing(had);
      return had;
    }
    const { m, gone } = magnets.add(w, t, beatNow());
    if (gone) lift(gone);
    sing(m);
    show();
    return m;
  }

  function add(ends: Ends) {
    if (wires.length >= WIRES) remove(wires[0]);
    let slot = 0;
    while (wires.some((w) => w.slot === slot)) slot++;
    const w: Wire = { ...ends, slot, pitch: 0 };
    wires.push(w);
    settle(w, snapped(w));
    return w;
  }
  function remove(w: Wire) {
    for (const m of magnets.list.filter((m) => m.wire === w)) lift(m);
    wires = wires.filter((x) => x !== w);
    looks.delete(w);
    if (chosen === w) chosen = undefined;
    for (const [id, h] of hands) if ((h.has === 'wire' || h.has === 'post') && h.wire === w) hands.delete(id);
    send({ type: 'tune', string: w.slot, pitch: 0, x: 0.5 });
  }

  // ---- Hands ----

  /** Keeps a point on the stage, clear of the buttons. */
  const inside = ({ x, y }: Point) => ({ x: clamp(x, 14, STAGE.width - 14), y: clamp(y, 14, STAGE.height - 14) });
  /** The wire whose × is showing, and until when. */
  let chosen: Wire | undefined;
  let chosenTill = 0;
  let told = { text: '', till: 0 };
  /** Where a magnet sits: on its wire, or pushed aside with it. */
  const placeOf = (m: Magnet) => ({ x: m.wire.ax + (m.wire.bx - m.wire.ax) * m.at, y: m.wire.ay + (m.wire.by - m.wire.ay) * m.at });
  type Under = { magnet: Magnet } | { wire: Wire; end: 'a' | 'b' } | { wire: Wire; t: number } | undefined;
  /** What is under a point. How near that is, is how near it looks. */
  function under(e: PointerEvent): Under {
    const { x, y } = even.at(e);
    const per = 1 / even.frame().scale;
    const near = NEAR[e.pointerType === 'touch' ? 'touch' : 'mouse'];
    let best: Under;
    let least = near.magnet * per;
    for (const m of magnets.list) {
      const p = placeOf(m);
      const far = Math.hypot(p.x - x, p.y - y);
      if (far < least) [best, least] = [{ magnet: m }, far];
    }
    if (best) return best;
    least = near.post * per;
    for (const w of wires)
      for (const end of ['a', 'b'] as const) {
        const far = Math.hypot(w[`${end}x`] - x, w[`${end}y`] - y);
        if (far < least) [best, least] = [{ wire: w, end }, far];
      }
    if (best) return best;
    least = near.wire * per;
    for (const w of wires) {
      const { t, far } = nearest(w, x, y);
      if (far < least) [best, least] = [{ wire: w, t }, far];
    }
    return best;
  }
  const choose = (w?: Wire) => {
    if (w) chosen = w;
    chosenTill = clock() + (w ? 2.5 : 0.5);
  };
  let over: Under;
  const showCursor = () => {
    const h = [...hands.values()].at(-1);
    canvas.dataset.cursor = h
      ? h.has === 'ground' ? 'draw' : h.has === 'strum' ? 'strum' : h.has === 'wire' && !h.lifted ? 'push' : 'hold'
      : !over ? 'draw' : 'magnet' in over ? 'magnet' : 'end' in over ? 'end' : 'wire';
  };
  /** How hard a sweep plucks: by how fast it crosses, in stage units a second. */
  const force = (speed: number) => clamp((speed / 2600) ** 0.7, 0.12, 1);
  /** Plucks every wire the move from `a` to `b` crosses. */
  function strum(a: Point, b: Point, seconds: number, skip?: Wire) {
    const speed = Math.hypot(b.x - a.x, b.y - a.y) / Math.max(seconds, 0.004);
    let any = false;
    for (const w of wires) {
      if (w === skip) continue;
      const t = crossing(w, a.x, a.y, b.x, b.y);
      if (t === undefined) continue;
      pluck(w, t, force(speed));
      any = true;
    }
    return any;
  }
  /** Semitones a wire pushed aside this far is raised by: it is stretched, so its tension rises. */
  const raised = (w: Wire, t: number, aside: number) => {
    const L = lengthOf(w);
    const stretch = (Math.hypot(t * L, aside) + Math.hypot((1 - t) * L, aside)) / L - 1;
    return Math.min(3, 6 * Math.log2(1 + stretch / 0.004));
  };
  const most = (w: Wire) => Math.min(70, 0.14 * lengthOf(w));

  canvas.onpointerdown = (e) => {
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    const p = inside(even.at(e));
    const at = under(e);
    const base = { from: p, down: { x: e.clientX, y: e.clientY }, last: p, at: clock(), ...p, moved: false };
    if (!at) hands.set(e.pointerId, { ...base, has: 'ground', across: e.shiftKey });
    else if ('magnet' in at) hands.set(e.pointerId, { ...base, has: 'magnet', magnet: at.magnet, away: false });
    else {
      const was = { ax: at.wire.ax, ay: at.wire.ay, bx: at.wire.bx, by: at.wire.by };
      if ('end' in at) hands.set(e.pointerId, { ...base, has: 'post', wire: at.wire, end: at.end, was });
      else hands.set(e.pointerId, { ...base, has: 'wire', wire: at.wire, t: at.t, aside: 0, lifted: false, was });
      choose(at.wire);
    }
    over = undefined;
    showCursor();
    shell.touched();
  };
  canvas.onpointermove = (e) => {
    const p = inside(even.at(e));
    const h = hands.get(e.pointerId);
    if (!h) {
      if (e.pointerType === 'touch') return;
      over = under(e);
      if (over && 'wire' in over) choose(over.wire);
      return showCursor();
    }
    const now = clock();
    const seconds = now - h.at;
    const last = h.last;
    Object.assign(h, { x: p.x, y: p.y, last: p, at: now });
    h.moved ||= Math.hypot(e.clientX - h.down.x, e.clientY - h.down.y) > TAP;
    // A hand cannot pass through a wire without playing it. Shift draws across them.
    if (h.has === 'strum' || (h.has === 'ground' && !h.across)) {
      if (strum(last, p, seconds) && h.has === 'ground') hands.set(e.pointerId, { ...h, has: 'strum' });
      return showCursor();
    }
    if (!h.moved) return;
    switch (h.has) {
      case 'wire': {
        const { wire: w, was } = h;
        if (h.lifted) {
          const [dx, dy] = [p.x - h.from.x, p.y - h.from.y];
          Object.assign(w, { ax: was.ax + dx, ay: was.ay + dy, bx: was.bx + dx, by: was.by + dy });
          say(w);
          break;
        }
        const { t, side } = nearest(w, p.x, p.y);
        h.t = clamp(t, 0.06, 0.94);
        h.aside = clamp(side, -most(w), most(w));
        send({ type: 'push', string: w.slot, semitones: raised(w, h.t, h.aside) });
        break;
      }
      case 'post': {
        const { wire: w, end, was } = h;
        const [dx, dy] = [p.x - h.from.x, p.y - h.from.y];
        Object.assign(w, end === 'a' ? { ax: was.ax + dx, ay: was.ay + dy } : { bx: was.bx + dx, by: was.by + dy });
        // A ringing wire steps through the notes as it is stretched, as a tuning peg would take it.
        const { pitch } = snapped(w);
        if (pitch !== w.pitch && lengthOf(w) >= LEAST) {
          w.pitch = pitch;
          for (const m of magnets.list) if (m.wire === w) sing(m);
        }
        say(w);
        break;
      }
      case 'magnet': {
        const m = h.magnet;
        const { t, far } = nearest(m.wire, p.x, p.y);
        h.away = far > AWAY;
        const node = harmonicAt(t);
        if (!h.away && (node.t !== m.at || node.n !== m.n)) {
          const was = m.n;
          Object.assign(m, { at: node.t, n: node.n });
          if (was !== node.n) sing(m);
        }
      }
    }
    showCursor();
  };
  const letGoOf = (e: PointerEvent) => {
    const h = hands.get(e.pointerId);
    if (!h) return;
    hands.delete(e.pointerId);
    const up = e.type === 'pointerup';
    switch (h.has) {
      case 'ground': {
        const ends = { ax: h.from.x, ay: h.from.y, bx: h.x, by: h.y };
        if (up && h.moved && lengthOf(ends) >= LEAST) choose(add(ends));
        break;
      }
      case 'wire': {
        const w = h.wire;
        if (!up) Object.assign(w, h.was);
        // Let go of, it springs back.
        send({ type: 'push', string: w.slot, semitones: 0 });
        if (h.lifted || !up) {
          say(w);
          break;
        }
        if (!h.moved) {
          const m = attach(w, h.t);
          told = { text: m.n === 1 ? 'Its own note' : `Harmonic ${m.n}`, till: clock() + 1.4 };
          break;
        }
        // And rings, as hard as it was pushed.
        if (Math.abs(h.aside) > 3) pluck(w, h.t, clamp(Math.abs(h.aside) / most(w), 0.2, 1));
        break;
      }
      case 'post': {
        const w = h.wire;
        if (!up) Object.assign(w, h.was);
        const [cx, cy] = [(w.ax + w.bx) / 2, (w.ay + w.by) / 2];
        // Pushed together until it is nothing, it is gone.
        if (lengthOf(w) < LEAST * 0.7 || cx < 0 || cy < 0 || cx > STAGE.width || cy > STAGE.height) remove(w);
        else settle(w, snapped(w), h.end === 'a' ? 'b' : 'a');
        break;
      }
      case 'magnet': {
        const m = h.magnet;
        if (h.away && up) lift(m);
        else if (!h.moved && up) {
          magnets.turn(m, beatNow());
          retime(m);
          sing(m);
          show();
          told = { text: PACES[m.pulse], till: clock() + 1.4 };
        }
      }
    }
    showCursor();
  };
  canvas.onpointerup = letGoOf;
  canvas.onpointercancel = letGoOf;
  canvas.onpointerleave = () => {
    over = undefined;
  };
  canvas.oncontextmenu = (e) => e.preventDefault();
  off.onpointerenter = () => (chosenTill = Infinity);
  off.onpointerleave = () => choose();
  off.onclick = () => chosen && remove(chosen);

  // ---- Keys ----

  /** Notes that keys are holding, by the string that plays each, and those the pedal is. */
  const keys = new Map<string, { string: number; pitch: number }>();
  const sustained = new Set<number>();
  let pedal = false;
  let spare = 0;
  const shift = { col: 0, row: 0 };
  /** A hand on a string stops it, unless a magnet is keeping it singing. */
  const damp = (string: number) => {
    if (!magnets.list.some((m) => m.wire.slot === string)) send({ type: 'damp', string, on: true });
  };
  /** A key plucks the wire with its note, or, if there is none, a string of its own that is not seen. */
  function play(key: string, pitch: number, vel: number) {
    const w = wires.find((w) => Math.abs(w.pitch - pitch) < 0.05);
    let string: number;
    if (w) {
      pluck(w, 0.22, vel);
      string = w.slot;
    } else {
      string = WIRES + (spare++ % (STRINGS - WIRES));
      if (!early()) send({ type: 'pluck', id: ++ids, string, time: 0, force: vel, at: 0.22, pitch });
    }
    sustained.delete(string);
    keys.set(key, { string, pitch });
  }

  const singButton = document.getElementById('sing')!;
  const syncButtons = () => {
    singButton.setAttribute('aria-pressed', String(settings.singOn));
    shell.renamed();
  };
  singButton.onclick = () => {
    settings.singOn = !settings.singOn;
    save(STORE, settings);
    syncButtons();
    magnets.list.forEach(sing);
  };
  const empty = () => {
    for (const m of [...magnets.list]) lift(m);
  };
  document.getElementById('unstring')!.onclick = () => {
    empty();
    for (const w of [...wires]) remove(w);
  };
  /** What there is when it is first opened. */
  const begin = (beat: number) => {
    empty();
    for (const w of [...wires]) remove(w);
    for (const [x, y, turn, semitones] of START) {
      const long = ROOT * 2 ** (-semitones / 12);
      looks.delete(add({ ax: x, ay: y, bx: x + Math.cos((turn * Math.PI) / 180) * long, by: y + Math.sin((turn * Math.PI) / 180) * long }));
    }
    for (const [i, at] of START_MAGNETS) {
      const { m } = magnets.add(wires[i], at, beat);
      sing(m);
    }
    show();
  };

  // ---- Picture ----

  /** How far a wire swings, by what the engine says and what was just done to it, in stage units. */
  function swingOf(w: Wire, dt: number) {
    const look = lookOf(w);
    look.since += dt;
    const heard = synth.detail;
    const ring = heard?.[1 + w.slot * 2] ?? 0;
    const held = heard?.[2 + w.slot * 2] ?? 0;
    const long = Math.sqrt(lengthOf(w) / 800);
    const kick = look.kick * Math.exp(-look.since * 3.5) * 0.22;
    const swing = Math.min(24, 60 * Math.max(0, Math.max(ring - held * 1.4, kick)) ** 0.75 * long);
    return { swing: calm ? swing * 0.3 : swing, sing: Math.min(15, 80 * held ** 0.85 * long) * (calm ? 0.3 : 1), level: ring };
  }

  let marks: HTMLElement[] = [];
  function name() {
    const want = settings.names === 'all' ? wires.length : 0;
    while (marks.length < want) {
      const m = document.createElement('span');
      labels.append(m);
      marks.push(m);
    }
    while (marks.length > want) marks.pop()!.remove();
  }

  tune();
  begin(0);

  return {
    settings, defaults: DEFAULTS, store: STORE, groups: GROUPS, scope, settles: 4,
    changed(which) {
      if (!which || ['key', 'scale', 'octave', 'temperament'].includes(which)) tune();
      if (which === 'singOn' || !which) magnets.list.forEach(sing);
      pushSound();
      show();
      syncButtons();
    },
    hint() {
      const text = (press: string) => `Draw a wire on open ground. Sweep across wires to play them, or ${press} one to put a magnet on it.`;
      return { mouse: text('click'), touch: text('tap') };
    },
    reset() {
      Object.assign(settings, DEFAULTS);
      Object.assign(shift, { col: 0, row: 0 });
      hands.clear();
      tune();
      begin(beatNow());
    },
    wake() {
      pulses = [];
      magnets.skip(beatNow());
      pushSound();
      for (const w of wires) say(w);
      magnets.list.forEach(retime);
      magnets.list.forEach(sing);
      show();
    },
    layout() {
      scene.resize();
    },
    play: run,
    keys: {
      note: (key, midi, vel) => play(key, tuning.tune(midi), vel),
      place(key, col, row, vel) {
        play(key, tuning.note(Math.max(0, col + shift.col + (row + shift.row) * tuning.size)).pitch, vel);
      },
      shift(cols, rows) {
        shift.col = Math.max(0, Math.min(tuning.size - 1, shift.col + cols));
        shift.row = Math.max(-1, Math.min(3, shift.row + rows));
        return { ...shift };
      },
      up(key) {
        const note = keys.get(key);
        if (!note) return;
        keys.delete(key);
        if (pedal) sustained.add(note.string);
        else damp(note.string);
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
        for (const { string } of keys.values()) damp(string);
        sustained.forEach(damp);
        keys.clear();
        sustained.clear();
      },
      release(which = () => true) {
        for (const key of [...keys.keys()]) if (which(key)) this.up(key);
        if (which('pedal')) this.setPedal(false);
      },
    },
    draw(dt, now) {
      const heard = synth.detail;
      const hot = heard?.[0] ?? 0;
      const beat = synth.running ? tempo.beatAt(synth.time - synth.latency) : beatNow();
      pulses = pulses.filter((p) => {
        if (p.beat > beat) return true;
        pulled.set(p.m, p.beat);
        return false;
      });
      for (const h of hands.values()) if (h.has === 'wire' && !h.moved && !h.lifted && now - h.at > LIFT) {
        h.lifted = true;
        showCursor();
      }
      if (now > chosenTill) chosen = undefined;

      const { width: W, height: H } = STAGE;
      // The lamp drifts a little, so that glints slide slowly along the wires even when nothing moves.
      const drift = calm ? 0 : now;
      const lights: [number, number, number][] = [
        [W * (0.34 + 0.07 * Math.sin(drift * 0.045)), H * (0.3 + 0.06 * Math.sin(drift * 0.033 + 1)), W * 0.36],
        [W * 0.95, H * 0.85, W * 0.5],
        [W * 0.5, H * 1.2, W * 0.2],
      ];
      const drawn: WireLook[] = [];
      const posts: PostLook[] = [];
      const singing = new Map<Wire, { n: number; level: number }>();
      for (const m of magnets.list) singing.set(m.wire, { n: m.n, level: 0 });
      for (const w of wires) {
        const look = lookOf(w);
        const k = Math.exp(-(now - look.gave) / 0.07);
        const g = look.give;
        const [ax, ay, bx, by] = [w.ax + g.ax * k, w.ay + g.ay * k, w.bx + g.bx * k, w.by + g.by * k];
        const h = [...hands.values()].find((h) => (h.has === 'wire' || h.has === 'post') && h.wire === w);
        const pushed = h?.has === 'wire' && !h.lifted ? h : undefined;
        const { swing, sing: held, level } = swingOf(w, dt);
        const s = singing.get(w);
        // Only a pushed amp makes wires glow, and only those it hears.
        const heat = Math.min(1, clamp((hot - 0.25) / 0.65) ** 1.2 * clamp(level * 10) ** 0.6);
        drawn.push({ ax, ay, bx, by, hand: h ? (h.has === 'wire' && h.lifted ? 2 : 1) : w === chosen ? 0.5 : 0, at: pushed?.t ?? 0.5, aside: pushed?.aside ?? 0, swing, n: s?.n ?? 1, sing: s ? held : 0, heat });
        const end = h?.has === 'post' ? h.end : undefined;
        posts.push({ x: ax, y: ay, hand: end === 'a' ? 1 : 0 }, { x: bx, y: by, hand: end === 'b' ? 1 : 0 });
      }
      // The wire being drawn, at the length it will settle to.
      for (const h of hands.values())
        if (h.has === 'ground' && h.moved) {
          const ends = { ax: h.from.x, ay: h.from.y, bx: h.x, by: h.y };
          if (lengthOf(ends) < LEAST) continue;
          drawn.push({ ...ends, hand: 1, at: 0.5, aside: 0, swing: 0, n: 1, sing: 0, heat: 0 });
          posts.push({ x: ends.ax, y: ends.ay, hand: 0 }, { x: ends.bx, y: ends.by, hand: 1 });
          const { length } = snapped(ends);
          const k = length / lengthOf(ends);
          posts.push({ x: ends.ax + (ends.bx - ends.ax) * k, y: ends.ay + (ends.by - ends.ay) * k, hand: 0.4 });
        }

      const seen = (m: Magnet) => (gains[m.slot + 2] && settings.singOn ? 1 : 0.25) * (pointed && pointed !== m ? 0.5 : 1);
      const looked: MagnetLook[] = magnets.list.map((m) => {
        const h = [...hands.values()].find((h) => h.has === 'magnet' && h.magnet === m);
        const at = h?.has === 'magnet' && h.away ? { x: h.x, y: h.y } : placeOf(m);
        const w = m.wire;
        const since = pulled.has(m) ? ((beat - pulled.get(m)!) * 60) / tempo.bpm : 9;
        const pull = PULSES[m.pulse] ? Math.exp(-since * 6) : clamp((heard?.[2 + w.slot * 2] ?? 0) * 14);
        return { ...at, turn: Math.atan2(w.by - w.ay, w.bx - w.ax), colour: TINTS[m.slot], there: seen(m), pull: settings.singOn ? pull : 0, hand: h ? 1 : 0 };
      });
      scene.draw(dt, now, hot, lights, drawn, posts, looked);

      const { scale } = even.frame();
      for (const [m, sign] of signs) {
        const { x, y } = even.shown(placeOf(m).x, placeOf(m).y);
        // Clear of the magnet, which is to be pressed as well: above it if there is room, otherwise below.
        const room = y > 90;
        sign.style.translate = `${x.toFixed(1)}px ${(y + (room ? -MAGNET * scale - 44 : MAGNET * scale + 10)).toFixed(1)}px`;
        sign.classList.toggle('under', !room);
        sign.classList.toggle('off', !gains[m.slot + 2]);
      }
      off.hidden = !chosen || [...hands.values()].some((h) => h.moved);
      if (chosen) {
        // Beside its middle, so that both ends stay free: below if there is room, otherwise above.
        const a = even.shown(chosen.ax, chosen.ay);
        const b = even.shown(chosen.bx, chosen.by);
        const far = 46 / (Math.hypot(b.x - a.x, b.y - a.y) || 1);
        const down = b.x < a.x ? -far : far;
        let [x, y] = [(a.y - b.y) * down, (b.x - a.x) * down];
        const [mx, my] = [(a.x + b.x) / 2, (a.y + b.y) / 2];
        if (my + y > view.height - BELOW * scale - 20 || mx + x < 24 || mx + x > view.width - 24) [x, y] = [-x, -y];
        off.style.translate = `${(mx + x).toFixed(1)}px ${(my + y - 28).toFixed(1)}px`;
      }
      name();
      marks.forEach((m, i) => {
        const w = wires[i];
        const { name } = tuning.describe(w.pitch);
        const tonic = (((Math.round(w.pitch) - Note.chroma(settings.key)!) % 12) + 12) % 12 === 0;
        if (m.textContent !== name) m.textContent = name;
        m.classList.toggle('tonic', tonic);
        const { x, y } = even.shown((w.ax + w.bx) / 2, (w.ay + w.by) / 2);
        m.style.transform = `translate(${x.toFixed(1)}px, ${(y - 22).toFixed(1)}px) translate(-50%, -50%)`;
      });
    },
    readout(now) {
      if (now < told.till) return told.text;
      const key = [...keys.values()].at(-1);
      if (key) return tuning.spell(key.pitch);
      for (const h of hands.values()) {
        if (h.has === 'ground' && h.moved && lengthOf({ ax: h.from.x, ay: h.from.y, bx: h.x, by: h.y }) >= LEAST) return tuning.describe(snapped({ ax: h.from.x, ay: h.from.y, bx: h.x, by: h.y }).pitch).name;
        if (h.has === 'post' || h.has === 'wire') return tuning.describe(h.wire.pitch).name;
        if (h.has === 'magnet') return tuning.describe(h.magnet.wire.pitch + above(h.magnet.n)).name;
      }
      if (over && 'magnet' in over) return tuning.describe(over.magnet.wire.pitch + above(over.magnet.n)).name;
      if (over && 'wire' in over) return tuning.describe(over.wire.pitch).name;
      return '';
    },
    letGo() {
      for (const h of hands.values()) if (h.has === 'wire') send({ type: 'push', string: h.wire.slot, semitones: 0 });
      hands.clear();
      over = undefined;
      showCursor();
    },
    stop() {
      this.keys.silence();
      this.letGo();
      empty();
      pulses = [];
      send({ type: 'panic' });
    },
    keep: () => ({
      wires: wires.map(({ ax, ay, bx, by }) => ({ ax: short(ax, 2), ay: short(ay, 2), bx: short(bx, 2), by: short(by, 2) })),
      magnets: magnets.list.map(({ slot, mute, solo, wire, at, pulse, start, beats }) => ({ slot, mute, solo, wire: wires.indexOf(wire), at, pulse, start: phase(start, beats) })),
    }),
    open(kept) {
      const { wires: saved, magnets: held } = obj(kept);
      this.letGo();
      empty();
      for (const w of [...wires]) remove(w);
      const [W, H] = [STAGE.width, STAGE.height];
      for (const w of list(saved, WIRES)) {
        const ends = { ax: num(w.ax, -W, 2 * W), ay: num(w.ay, -H, 2 * H), bx: num(w.bx, -W, 2 * W), by: num(w.by, -H, 2 * H) };
        if (lengthOf(ends) >= LEAST * 0.7) looks.delete(add(ends));
      }
      for (const { slot, mute, solo, ...m } of slotted(held)) {
        const w = wires[Math.round(num(m.wire, -1, WIRES, -1))];
        if (!w || magnets.list.some((x) => x.wire === w)) continue;
        const pulse = Math.round(num(m.pulse, 0, PULSES.length - 1));
        const node = harmonicAt(num(m.at, 0, 1, 0.5));
        const magnet: Magnet = { slot, mute, solo, wire: w, at: node.t, n: node.n, pulse, start: 0, beats: 4, count: 0 };
        magnets.time(magnet, 0);
        magnet.start = num(m.start, 0, magnet.beats);
        magnets.list.push(magnet);
      }
      magnets.skip(beatNow());
      magnets.list.forEach(sing);
      syncButtons();
      show();
    },
  };
}
