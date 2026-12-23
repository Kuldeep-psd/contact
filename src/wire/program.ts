import { list, num, obj, phase, short, slotted, whole } from '../arrangement';
import { film } from '../asked';
import { calm } from '../device';
import type { Program, Shell } from '../program';
import { Scope, TRAIL_COLOURS } from '../scope';
import { load, save } from '../settings';
import { even, STAGE } from '../stage';
import { SOURCES } from '../synth/instrument';
import { Timeline, type Kept } from '../timeline';
import { Tuning } from '../tuning';
import { LOOPED, WIRES, type WireEvent } from './events';
import { Scene, type ThingLook, type WireLook } from './scene';
import { DEFAULTS, GROUPS, STORE } from './settings';
import { KIND } from './shaders';
import { DIAL, DOCK, FELT, LAYOUT, LEAST, PEDAL, ROOT, ROW, START_CHORDS, START_LOOP, START_MAGNET, U } from './start';
import {
  aside, BAR, downAt, due, frame, harmonicAt, keeping, lengthOf, nearest, over, PACE_NAMES, PACES, plucks, REACH, RISE, snap, strands, trim, within, zoneAt,
  type Chord, type Loop, type Stroke, type Zone,
} from './wires';

const canvas = document.querySelector<HTMLCanvasElement>('#wire canvas')!;
const labels = document.querySelector<HTMLElement>('#wire .names')!;
const rowEl = document.getElementById('wire-parts')!;
const off = document.getElementById('wire-off') as HTMLButtonElement;
const pedalEl = document.getElementById('wire-pedal') as HTMLButtonElement;
const paceEl = document.getElementById('wire-pace') as HTMLButtonElement;
const previewEl = document.getElementById('wire-preview')!;
const readoutEl = document.getElementById('readout')!;

type Point = { x: number; y: number };
/** A magnet on a wire: which, as socket × 3 + its place in the chord, where along it, and the harmonic that sings there. */
interface Magnet extends Kept {
  kind: 'magnet';
  wire: number;
  at: number;
  n: number;
}
/** A loop the pedal kept, with how far it has been sent and the strings it left ringing. */
interface Looped extends Loop {
  kind: 'loop';
  next: number;
  ringing: Set<number>;
}
type Part = Magnet | Looped;
/** What a hand has hold of. `down` is where it came down in the window. */
type Hand = { down: Point; moved: boolean } & (
  | { has: 'pick'; scratch: boolean }
  | { has: 'peg'; chord: Chord; from: number; was: number }
  | { has: 'socket'; socket: number; length?: number }
  | { has: 'magnet'; magnet?: Magnet; x: number; y: number }
);
/** What is under a point. */
type Under =
  | { is: 'chord'; chord: Chord; s: number; zone: Zone }
  | { is: 'peg'; chord: Chord }
  | { is: 'socket'; socket: number }
  | { is: 'magnet'; magnet: Magnet }
  | { is: 'dock' };
/** A stroke on its way, for the picture: when it is heard, which wires, and how. */
type Kick = { time: number; socket: number; s: number; wires: { wire: number; delay: number }[]; force: number; mute: number; down: boolean; accent: boolean; live: boolean };

/** Things learned, so that the readout stops teaching them. */
const LEARN = { hold: 1, felt: 2, pedal: 4, scratch: 8, pace: 16, retune: 32, magnet: 64, accent: 128 };
/** Seconds of strokes of yours sent ahead: short, so that letting go or moving is soon heard. */
const AHEAD = 0.06;
/** Pixels a press may wander and still be a tap. */
const TAP = 6;
/** Magnets there are, and how loud a drone is let through. */
const MAGNETS = 2;
const DRONE = 0.55;
/** Kept things there can be, loops and magnets together. */
const MOST = SOURCES - 2;
/** Beats of strokes remembered, for the pedal. */
const MEMORY = 40;
const MAGNET_SIZE = 25 * U;
const PICK = 31 * U;
/** Fainter copies trailing a pick that is down. */
const ECHOES = 3;
/** How far along from `o` the way `d` goes it first comes into a box, as its left, top, right and bottom. */
function enters(o: Point, d: Point, [x0, y0, x1, y1]: number[]) {
  let [lo, hi] = [0, Infinity];
  for (const [p, v, a, z] of [[o.x, d.x, x0, x1], [o.y, d.y, y0, y1]]) {
    if (Math.abs(v) < 1e-9) {
      if (p < a || p > z) return Infinity;
      continue;
    }
    lo = Math.max(lo, Math.min((a - p) / v, (z - p) / v));
    hi = Math.min(hi, Math.max((a - p) / v, (z - p) / v));
  }
  return lo <= hi ? lo : Infinity;
}
const clamp = (x: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
const smooth = (x: number) => clamp(x) * clamp(x) * (3 - 2 * clamp(x));
const colour = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
const TINTS = TRAIL_COLOURS.map(colour);
const NONE: [number, number, number, number] = [0, 0, 0, 0];
/** What the pick does in each zone, as the readout says it. */
const ZONE_HOVER: Record<Zone, string> = { chug: 'Hold to chug', chord: 'Hold to play the chord', two: 'Hold for root and fifth', one: 'Hold for one note' };
const ZONE_PLAYING: Record<Zone, string> = { chug: 'Chug', chord: 'Chord', two: 'Root and fifth', one: 'Note' };
/** Where the pace dial points for each pace, in radians from straight up. */
const DIAL_AT = [-0.87, 0, 0.87];

/** Your cursor is a pick that keeps swinging in time. Hold to let it hit the wires: on the felt it chugs, on the steel it rings. The pedal keeps what you played as a loop. */
export function wire(shell: Shell): Program {
  const { synth, tempo, clock } = shell;
  const settings = load(STORE, DEFAULTS);
  settings.pace = whole(settings.pace, 0, PACES.length - 1);
  /** What has been done once, so the readout need not teach it again. Kept apart from the settings, which files and resets replace. */
  const learned = load(`${STORE}-learned`, { bits: 0 });
  const learn = (bit: number) => {
    if (learned.bits & bit) return;
    learned.bits |= bit;
    save(`${STORE}-learned`, learned);
  };
  const scene = new Scene(canvas, LAYOUT);
  const hands = new Map<number, Hand>();
  /** The chord in each socket, if it is strung. */
  const chords: (Chord | undefined)[] = LAYOUT.sockets.map(() => undefined);
  const strung = () => chords.filter((c): c is Chord => !!c);
  const parts: Part[] = [];
  const loops = () => parts.filter((p): p is Looped => p.kind === 'loop');
  const magnets = () => parts.filter((p): p is Magnet => p.kind === 'magnet');

  let tuning: Tuning;
  let ladder: Tuning;
  const tune = () => {
    try {
      tuning = new Tuning(settings);
    } catch {
      Object.assign(settings, { key: DEFAULTS.key, scale: DEFAULTS.scale });
      tuning = new Tuning(settings);
    }
    // An octave lower, so that a chord a little longer than the key note still has notes.
    ladder = new Tuning({ ...settings, octave: settings.octave - 1 });
    for (const c of strung()) settle(c, c.length);
  };
  /** How long a chord may be in a socket: its root's peg stays on the stage. */
  const longest = (socket: number) => {
    const { o, d } = frame(LAYOUT, socket);
    const room = (v: number, lo: number, hi: number, from: number) => (v > 0 ? (hi - from) / v : v < 0 ? (lo - from) / v : Infinity);
    const m = 40 * U;
    let most = Math.min(room(d.x, m, STAGE.width - m, o.x), room(d.y, m, STAGE.height - m, o.y));
    // Nor into the pedal, the dial, the dock or the row of what is kept, with room to spare.
    const g = 60 * U;
    for (const b of [{ ...PEDAL }, { x: DIAL.x, y: DIAL.y, w: DIAL.r * 2, h: DIAL.r * 2 }, { ...DOCK }, { x: ROW.x - 150 * U, y: ROW.y, w: 300 * U, h: 30 * U }])
      most = Math.min(most, enters(o, d, [b.x - b.w / 2 - g, b.y - b.h / 2 - g, b.x + b.w / 2 + g, b.y + b.h / 2 + g]));
    return most - LAYOUT.peg;
  };
  const snapped = (socket: number, length: number) => snap(clamp(length, LEAST, longest(socket)), ROOT, ladder, LEAST);
  /** Sets a chord to the nearest note to this length, and tells the engine. */
  function settle(c: Chord, length: number) {
    const s = snapped(c.socket, length);
    const changed = s.pitch !== c.pitch;
    Object.assign(c, { length: s.length, pitch: s.pitch });
    say(c.socket);
    if (changed) for (const m of magnets()) if (Math.floor(m.wire / 3) === c.socket) sing(m);
    return changed;
  }
  /** Chord names: the root's letter and a 5, as power chords are written. */
  const named = (c: Chord) => `${tuning.describe(c.pitch).name.replace(/-?\d+$/, '')}5`;
  const wiresOf = (c: Chord) => strands(LAYOUT, c.socket, c.length);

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
  /** Tells the engine a socket's notes, on both its strings, or that it is empty. */
  function say(socket: number) {
    const c = chords[socket];
    const ends = c ? wiresOf(c) : [];
    for (let k = 0; k < 3; k++) {
      const pitch = c ? c.pitch + RISE[k] : 0;
      const x = c ? clamp((ends[k].ax + ends[k].bx) / 2 / STAGE.width) : 0.5;
      for (const string of [socket * 3 + k, LOOPED(socket * 3 + k)]) send({ type: 'tune', string, pitch, x });
    }
  }
  function sing(m: Magnet) {
    send({ type: 'magnet', string: LOOPED(m.wire), harmonic: chords[Math.floor(m.wire / 3)] ? m.n : 0, id: ++ids, source: m.slot + 2 });
  }

  const timeline = new Timeline(tempo, (pitch) => tuning.describe(pitch).name);
  const scope = new Scope<Part>(synth, timeline, {
    layers: ['Wires', 'Loops', 'Magnets', 'Amp', 'Room'],
    values: (s) => [
      s.ringing ? `${s.ringing} ringing` : 'silent', s.looping ? `${s.looping} ringing` : 'silent', s.singing ? `${s.singing} singing` : 'none',
      s.heat < 0.15 ? 'clean' : s.heat < 0.4 ? 'warm' : s.heat < 0.7 ? 'driven' : 'saturated', `${s.reverb.toFixed(1)} s`,
    ],
    other: '', kept: 'Loop',
    wave: '#b8bec6', whole: '#e9d2b0', panel: '#0d0f12', grid: '#1d2127', bars: '#3a3f47', faint: '#8d949e', text: '#eceef1',
  });

  // ---- Time ----

  const opened = clock();
  const beatNow = () => tempo.beatAt(synth.running ? synth.time : clock() - opened);
  /** The beat being heard, which is when it is to be seen. */
  const heardTime = () => (synth.running ? synth.time - synth.latency : clock() - opened);
  const beatHeard = () => tempo.beatAt(heardTime());
  const per = () => PACES[settings.pace];

  /** Strokes of yours that met the wires lately, for the pedal. */
  let history: Stroke[] = [];
  /** Strokes on their way, for the picture. */
  let kicks: Kick[] = [];
  /** Strings of yours that may still ring: a new stroke lays a hand on them. */
  const ringing = new Set<number>();
  const magnetOn = (string: number) => magnets().some((m) => LOOPED(m.wire) === string);
  /** Plays a stroke at `time` on the audio clock: yours, or a loop's on its own strings. */
  function sound(st: Stroke, time: number, loop?: Looped) {
    const c = chords[st.socket];
    if (!c) return;
    const source = loop ? loop.slot + 2 : 0;
    const string = (k: number) => (loop ? LOOPED(st.socket * 3 + k) : st.socket * 3 + k);
    const all = plucks(st);
    const struck = new Set(all.map((p) => string(p.wire)));
    const left = loop ? loop.ringing : ringing;
    // One hand, one guitar: what it left ringing is stilled as the new stroke comes. A magnet keeps its wire singing.
    for (const s of left) if (!struck.has(s) && !magnetOn(s)) send({ type: 'damp', string: s, on: true, time, source });
    left.clear();
    for (const s of struck) left.add(s);
    const ends = wiresOf(c);
    for (const p of all) {
      const at = clamp((st.s * c.length) / lengthOf(ends[p.wire]), 0.04, 0.5);
      if (!early()) send({ type: 'pluck', id: ++ids, string: string(p.wire), time: time + p.delay, force: p.force, at, mute: p.mute, source });
    }
    kicks.push({ time: Math.max(time, synth.time), socket: st.socket, s: st.s * c.length, wires: all.map((p) => ({ wire: st.socket * 3 + p.wire, delay: p.delay })), force: all[0]?.force ?? 0, mute: all[0]?.mute ?? 0, down: st.down, accent: st.accent, live: !loop });
    if (kicks.length > 96) kicks.shift();
  }

  // ---- Your pick ----

  /** The next stroke of yours to send, as a place on the grid of your pace. */
  let next = -Infinity;
  /** The next stroke that lands is the first since a press, and hits hardest. */
  let accent = false;
  /** A note key held: the chord it holds the pick on. */
  const keyed = new Map<string, number>();
  /** Where a hand that is not pressing is, on the stage. */
  let hoverAt: Point | undefined;
  let finger = matchMedia('(hover: none)').matches;
  /** Whether the pick is down on the wires, and how: a scratch with the right button, or two fingers. */
  function holding() {
    const pick = [...hands.values()].filter((h) => h.has === 'pick');
    if (pick.length) return { scratch: pick.some((h) => h.has === 'pick' && h.scratch) || pick.length > 1 };
    return keyed.size ? { scratch: false } : undefined;
  }
  /** What the pick is over: from a key held, the body of that chord; otherwise where the hand is. */
  function aim(): { chord: Chord; s: number; zone: Zone } | undefined {
    const key = [...keyed.values()].at(-1);
    if (key !== undefined && chords[key]) return { chord: chords[key]!, s: chords[key]!.length * 0.3, zone: 'chord' };
    if (!hoverAt) return undefined;
    const at = over(LAYOUT, strung(), hoverAt.x, hoverAt.y);
    if (!at) return undefined;
    const s = clamp(at.s, 0, at.chord.length);
    const zone = zoneAt(LAYOUT, at.chord.length, s, FELT);
    return { chord: at.chord, s, zone: zone === 'peg' || !zone ? 'one' : zone };
  }
  /** One stroke of yours, number k on the grid, at `time`. Over bare slate it is a rest. */
  function strike(k: number, time: number) {
    const hold = holding();
    const a = aim();
    if (!hold || !a) return;
    const st: Stroke = { beat: k / per(), socket: a.chord.socket, zone: a.zone, scratch: hold.scratch, accent, down: downAt(k), per: per(), s: a.s / a.chord.length };
    accent = false;
    sound(st, time);
    history.push(st);
    if (history[0].beat < st.beat - MEMORY) history = history.filter((s) => s.beat > st.beat - MEMORY);
    learn(LEARN.hold);
    if (st.zone === 'chug' && !st.scratch) learn(LEARN.felt);
    if (st.scratch) learn(LEARN.scratch);
    if (st.accent && k % per() !== 0) learn(LEARN.accent);
  }
  /** Sends your strokes up to `until`, a little ahead. */
  function live(until: number) {
    if (!synth.running) return;
    const p = per();
    if (!holding()) next = Math.floor(beatHeard() * p) + 1;
    else {
      const last = Math.floor(tempo.beatAt(until) * p + 1e-9);
      for (next = Math.max(next, Math.floor(beatHeard() * p) + 1); next <= last; next++) strike(next, tempo.timeAt(next / p));
    }
    // Everything up to the bar line has been played: what the pedal is keeping is complete.
    if (pending && tempo.beatAt(until) >= pending.to * BAR) capture();
  }
  /** A press: the pick comes down. A press just after a stroke plays it at once, and counts as on it. */
  function press() {
    accent = true;
    if (!synth.running) return;
    const p = per();
    const heard = beatHeard();
    const k = Math.floor(heard * p + 1e-9);
    next = k + 1;
    if (heard - k / p < 1 / (3 * p)) strike(k, 0);
    live(synth.time + AHEAD);
  }
  /** Let go: what was sent ahead is taken back, and the wires ring on. */
  function lift() {
    if (holding()) return;
    const now = synth.time;
    send({ type: 'cancel', source: 0, after: now });
    const beat = tempo.beatAt(now);
    history = history.filter((s) => s.beat <= beat + 1e-9);
    kicks = kicks.filter((k) => !k.live || k.time <= now);
    // What was taken back may have been about to still these: the next stroke stills them all.
    for (let i = 0; i < WIRES; i++) ringing.add(i);
    next = Math.floor(beatHeard() * per()) + 1;
  }

  // ---- The pedal ----

  /** Bars the pedal is keeping, until the bar line `to` comes. */
  let pending: { from: number; to: number } | undefined;
  let keptAt = -9;
  let told = { text: '', till: 0 };
  const tell = (text: string) => (told = { text, till: clock() + 1.6 });
  /** Takes a slot among the eight: a free one, or the oldest loop's. */
  function slot() {
    if (parts.length >= MOST) remove(loops()[0] ?? parts[0]);
    let s = 0;
    while (parts.some((p) => p.slot === s)) s++;
    return s;
  }
  function pedal() {
    learn(LEARN.pedal);
    if (pending) return tell(`Keeping until the end of bar ${pending.to - pending.from}`);
    const k = keeping(history, beatHeard());
    if (!k) return tell('Play something first');
    pending = k;
    if (k.to * BAR <= beatNow() + 1e-9 || !synth.running) capture();
    else tell(`Keeping until the end of bar ${k.to - k.from}`);
  }
  /** The bars the pedal is keeping are over: they become a loop, which starts at once, or at the bar line just come. */
  function capture() {
    // Let go before the bar it was keeping was over, it keeps only the bars that were played in.
    const k = trim(history, pending!.from, pending!.to);
    pending = undefined;
    if (!k) return tell('Play something first');
    const [from, to] = [k.from * BAR, k.to * BAR];
    const strokes = history.filter((s) => s.beat >= from - 1e-9 && s.beat < to - 1e-9).map((s) => ({ ...s }));
    const begin = Math.max(to, beatNow());
    const loop: Looped = { kind: 'loop', slot: slot(), start: from, beats: to - from, strokes, begin, next: begin - 1e-6, ringing: new Set(), mute: false, solo: false };
    parts.push(loop);
    keptAt = clock();
    tell(`Kept as loop ${loop.slot + 1} · click its chip to silence it`);
    show();
    if (synth.running) run(synth.time + 0.15);
  }

  // ---- What is kept ----

  /** Who gets through: those soloed if there are any, otherwise those not muted. You always do. */
  const gains = Array<number>(SOURCES).fill(1);
  const chips = new Map<Part, HTMLElement>();
  let pointed: Part | undefined;
  /** A chip the pointer is on, and whether on its ×. */
  let onChip: { part: Part; x: boolean } | undefined;
  const called = (p: Part) => `${p.kind === 'loop' ? 'loop' : 'magnet'} ${p.slot + 1}`;
  function show() {
    const soloing = parts.some((p) => p.solo);
    for (const p of parts) {
      const gain = +(soloing ? p.solo : !p.mute);
      gains[p.slot + 2] = gain;
      send({ type: 'level', source: p.slot + 2, level: gain * (p.kind === 'magnet' ? DRONE : 1) });
    }
    for (const [p, chip] of chips)
      if (!parts.includes(p)) {
        chip.remove();
        chips.delete(p);
        if (pointed === p) pointed = undefined;
        if (onChip?.part === p) onChip = undefined;
      }
    for (const p of parts) {
      if (chips.has(p)) continue;
      // A click on it silences it or brings it back; only its × takes it away.
      const chip = document.createElement('span');
      const main = Object.assign(document.createElement('button'), { type: 'button', className: 'main', ariaLabel: `Silence ${called(p)}` });
      main.append(String(p.slot + 1));
      if (p.kind === 'loop') {
        const bars = Object.assign(document.createElement('i'), { ariaHidden: 'true' });
        for (let b = 0; b < p.beats / BAR; b++) bars.append(document.createElement('b'));
        main.append(bars);
      } else main.classList.add('magnet');
      const x = Object.assign(document.createElement('button'), { type: 'button', className: 'x', textContent: '×', ariaLabel: `Take ${called(p)} away` });
      chip.append(main, x);
      chip.style.setProperty('--trail', TRAIL_COLOURS[p.slot]);
      main.onclick = () => {
        p.mute = !p.mute;
        p.solo = false;
        show();
      };
      x.onclick = () => remove(p);
      main.onpointerenter = () => (onChip = { part: p, x: false });
      x.onpointerenter = () => (onChip = { part: p, x: true });
      chip.onpointerenter = () => {
        pointed = p;
        told.till = 0;
      };
      chip.onpointerleave = () => {
        pointed = undefined;
        onChip = undefined;
      };
      chips.set(p, chip);
      // In order of their numbers, for the Tab key.
      const after = [...chips].filter(([q]) => q.slot > p.slot).sort(([a], [b]) => a.slot - b.slot)[0];
      rowEl.insertBefore(chip, after?.[1] ?? null);
    }
    scope.show(parts, null, gains, (p) => `${p.kind === 'loop' ? 'Loop' : 'Magnet'} ${p.slot + 1}`);
  }
  scope.onMix = (what, p) => {
    if (!p) return;
    const on = !p[what];
    p.mute = p.solo = false;
    p[what] = on;
    show();
  };
  scope.onPoint = (p) => (pointed = p);
  function remove(p: Part) {
    const at = parts.indexOf(p);
    if (at < 0) return;
    parts.splice(at, 1);
    if (p.kind === 'magnet') send({ type: 'magnet', string: LOOPED(p.wire), harmonic: 0, id: ++ids, source: p.slot + 2 });
    else {
      send({ type: 'cancel', source: p.slot + 2 });
      for (const s of p.ringing) if (!magnetOn(s)) send({ type: 'damp', string: s, on: true });
    }
    for (const [id, h] of hands) if (h.has === 'magnet' && h.magnet === p) hands.delete(id);
    show();
  }
  function putMagnet(wire: number, t: number, from?: Magnet) {
    const node = harmonicAt(t);
    if (from) {
      if (from.wire !== wire) send({ type: 'magnet', string: LOOPED(from.wire), harmonic: 0, id: ++ids, source: from.slot + 2 });
      const was = from.n !== node.n || from.wire !== wire;
      Object.assign(from, { wire, at: node.t, n: node.n });
      if (was) sing(from);
      return from;
    }
    const m: Magnet = { kind: 'magnet', slot: slot(), wire, at: node.t, n: node.n, start: 0, beats: BAR, mute: false, solo: false };
    parts.push(m);
    sing(m);
    show();
    learn(LEARN.magnet);
    return m;
  }
  /** Where a magnet is: on its wire. */
  function placeOf(m: Magnet) {
    const c = chords[Math.floor(m.wire / 3)];
    if (!c) return undefined;
    const w = wiresOf(c)[m.wire % 3];
    return { x: w.ax + (w.bx - w.ax) * m.at, y: w.ay + (w.by - w.ay) * m.at, turn: Math.atan2(-(w.bx - w.ax), w.by - w.ay) };
  }
  /** The magnets lying in the dock. */
  const docked = () => Array.from({ length: MAGNETS - magnets().length }, (_, i) => ({ x: DOCK.x + (i * 2 - 1) * 30 * U, y: DOCK.y + 4 * U }));

  // ---- Chords ----

  function string(socket: number, length: number) {
    chords[socket] = { socket, length: 0, pitch: 0 };
    settle(chords[socket]!, length);
  }
  /** The chord last taken down, with its magnets, so that a click on its bare plate puts it back. */
  let takenDown: { socket: number; length: number; magnets: { wire: number; at: number }[] } | undefined;
  function unstring(socket: number) {
    for (const m of magnets()) if (Math.floor(m.wire / 3) === socket) remove(m);
    chords[socket] = undefined;
    say(socket);
    if (chosen?.socket === socket) chosen = undefined;
  }
  const empty = () => {
    for (const p of [...parts]) remove(p);
    pending = undefined;
  };
  document.getElementById('unstring')!.onclick = empty;
  /** What there is when it is first opened: four chords, a riff going round, and a drone under it. */
  function begin(beat: number) {
    empty();
    LAYOUT.sockets.forEach((_, i) => string(i, ROOT * 2 ** (-START_CHORDS[i] / 12)));
    const loop: Looped = { kind: 'loop', slot: 0, start: 0, beats: 2 * BAR, strokes: START_LOOP.map((s) => ({ ...s })), begin: beat, next: beat, ringing: new Set(), mute: false, solo: false };
    parts.push(loop);
    const { socket, wire, at } = START_MAGNET;
    const node = harmonicAt(at);
    parts.push({ kind: 'magnet', slot: 1, wire: socket * 3 + wire, at: node.t, n: node.n, start: 0, beats: BAR, mute: false, solo: false });
    magnets().forEach(sing);
    show();
  }

  /** Sends what loops play up to `until`. */
  function run(until: number) {
    live(Math.min(until, synth.time + AHEAD));
    const to = tempo.beatAt(until);
    for (const loop of loops()) {
      if (gains[loop.slot + 2]) for (const st of due(loop, loop.next, to)) sound(st, tempo.timeAt(st.beat), loop);
      loop.next = Math.max(loop.next, to);
    }
  }

  // ---- Hands ----

  /** The chord whose × is showing, and until when. */
  let chosen: Chord | undefined;
  let chosenTill = 0;
  let onPedal = false;
  let onPace = false;
  function under(x: number, y: number): Under | undefined {
    const near = (finger ? 1.4 : 1) * LAYOUT.near;
    for (const m of magnets()) {
      const p = placeOf(m);
      if (p && Math.hypot(p.x - x, p.y - y) < MAGNET_SIZE * 1.3) return { is: 'magnet', magnet: m };
    }
    if (Math.abs(x - DOCK.x) < DOCK.w / 2 && Math.abs(y - DOCK.y) < DOCK.h / 2) return { is: 'dock' };
    for (const c of strung()) {
      const root = wiresOf(c)[0];
      if (Math.hypot(root.bx - x, root.by - y) < LAYOUT.peg + (finger ? 10 * U : 0)) return { is: 'peg', chord: c };
    }
    for (let i = 0; i < chords.length; i++) {
      if (chords[i]) continue;
      const { o, d } = frame(LAYOUT, i);
      const [px, py] = [x - o.x, y - o.y];
      const s = px * d.x + py * d.y;
      if (s > -50 * U && s < 160 * U && Math.abs(px * -d.y + py * d.x) < 46 * U) return { is: 'socket', socket: i };
    }
    const at = over({ ...LAYOUT, near }, strung(), x, y);
    if (!at) return undefined;
    const s = clamp(at.s, 0, at.chord.length);
    const zone = zoneAt(LAYOUT, at.chord.length, s, FELT);
    if (zone === 'peg' && at.off < near) return { is: 'peg', chord: at.chord };
    return { is: 'chord', chord: at.chord, s, zone: !zone || zone === 'peg' ? 'one' : zone };
  }
  let hover: Under | undefined;
  function showCursor() {
    const h = [...hands.values()].at(-1);
    let cursor = 'slate';
    if (h) cursor = h.has === 'pick' ? 'pick' : h.has === 'peg' ? 'peg' : h.has === 'socket' ? 'socket' : 'held';
    else if (hover) cursor = hover.is === 'chord' ? 'pick' : hover.is === 'peg' ? 'peg' : hover.is === 'socket' ? 'socket' : 'grab';
    if (cursor === 'peg') {
      // A resize cursor that lies along the chord.
      const c = h?.has === 'peg' ? h.chord : hover?.is === 'peg' ? hover.chord : undefined;
      const a = c ? ((LAYOUT.sockets[c.socket] % 180) + 180) % 180 : 0;
      cursor = ['ew', 'nwse', 'ns', 'nesw'][Math.round(a / 45) % 4];
    }
    if (canvas.dataset.cursor !== cursor) canvas.dataset.cursor = cursor;
  }
  const choose = (c?: Chord) => {
    if (c) chosen = c;
    chosenTill = clock() + (c ? 2.5 : 0.5);
  };

  canvas.onpointerdown = (e) => {
    if (e.button !== 0 && e.button !== 2) return;
    canvas.setPointerCapture(e.pointerId);
    finger = e.pointerType === 'touch';
    const { x, y } = even.at(e);
    hoverAt = { x, y };
    const base = { down: { x: e.clientX, y: e.clientY }, moved: false };
    told.till = 0;
    // A second finger on the wires is the fretting hand lying across them: the strokes go dead.
    const picking = [...hands.values()].some((h) => h.has === 'pick');
    const at = e.button === 0 && !(finger && picking) ? under(x, y) : undefined;
    if (at?.is === 'peg') {
      hands.set(e.pointerId, { ...base, has: 'peg', chord: at.chord, from: Math.hypot(x - frame(LAYOUT, at.chord.socket).o.x, y - frame(LAYOUT, at.chord.socket).o.y), was: at.chord.length });
      choose(at.chord);
    } else if (at?.is === 'socket') hands.set(e.pointerId, { ...base, has: 'socket', socket: at.socket });
    else if (at?.is === 'magnet') hands.set(e.pointerId, { ...base, has: 'magnet', magnet: at.magnet, x, y });
    else if (at?.is === 'dock' && magnets().length < MAGNETS) hands.set(e.pointerId, { ...base, has: 'magnet', x, y });
    else {
      if (finger && picking) {
        for (const h of hands.values()) if (h.has === 'pick') h.scratch = true;
        return;
      }
      const fresh = !holding();
      hands.set(e.pointerId, { ...base, has: 'pick', scratch: e.button === 2 });
      if (fresh || e.button === 2) press();
    }
    showCursor();
    shell.touched();
  };
  canvas.onpointermove = (e) => {
    const { x, y } = even.at(e);
    const h = hands.get(e.pointerId);
    if (!h) {
      if (e.pointerType === 'touch') return;
      finger = false;
      hoverAt = { x, y };
      const was = hover && `${hover.is}${'chord' in hover ? hover.chord.socket : ''}`;
      hover = under(x, y);
      // What was said of the last thing done gives way to what the hand is over now: at once if it is over something else.
      if ((hover && `${hover.is}${'chord' in hover ? hover.chord.socket : ''}`) !== was) told.till = Math.min(told.till, clock() + 0.3);
      if (hover?.is === 'peg') choose(hover.chord);
      return showCursor();
    }
    h.moved ||= Math.hypot(e.clientX - h.down.x, e.clientY - h.down.y) > TAP;
    switch (h.has) {
      case 'pick': {
        hoverAt = { x, y };
        // Both buttons, or the right alone, scratch.
        const scratch = (e.buttons & 2) !== 0;
        if (e.pointerType === 'mouse' && scratch !== h.scratch) {
          h.scratch = scratch;
          if (scratch) accent = true;
        }
        break;
      }
      case 'peg': {
        const c = h.chord;
        const { o } = frame(LAYOUT, c.socket);
        const want = h.was + Math.hypot(x - o.x, y - o.y) - h.from;
        if (settle(c, want)) {
          // A soft tick at each note, as a peg turns: the root, plucked and stilled at once.
          if (!early()) send({ type: 'pluck', id: ++ids, string: c.socket * 3, time: 0, force: 0.35, at: 0.2, mute: 0.75 });
          learn(LEARN.retune);
        }
        break;
      }
      case 'socket': {
        const { o, d } = frame(LAYOUT, h.socket);
        const s = (x - o.x) * d.x + (y - o.y) * d.y;
        h.length = s > LEAST * 0.6 ? snapped(h.socket, s).length : undefined;
        break;
      }
      case 'magnet': {
        Object.assign(h, { x, y });
        break;
      }
    }
    showCursor();
  };
  /** The wire a magnet held here would go on, and where along it. */
  function landing(x: number, y: number) {
    let best: { wire: number; t: number; far: number } | undefined;
    for (const c of strung())
      wiresOf(c).forEach((w, k) => {
        const { t, far } = nearest(w, x, y);
        if (far < 30 * U && (!best || far < best.far)) best = { wire: c.socket * 3 + k, t: clamp(t, 0.05, 0.95), far };
      });
    return best;
  }
  const letGoOf = (e: PointerEvent) => {
    const h = hands.get(e.pointerId);
    if (!h) return;
    hands.delete(e.pointerId);
    const up = e.type === 'pointerup';
    switch (h.has) {
      case 'pick':
        lift();
        break;
      case 'peg':
        if (!up) settle(h.chord, h.was);
        break;
      case 'socket':
        if (up && h.length) {
          string(h.socket, h.length);
          tell(`${named(chords[h.socket]!)} strung`);
        } else if (up && !h.moved && takenDown?.socket === h.socket) {
          const { socket, length, magnets: were } = takenDown;
          string(socket, length);
          for (const m of were) if (magnets().length < MAGNETS) putMagnet(m.wire, m.at);
          tell(`${named(chords[socket]!)} put back`);
        }
        if (up && chords[h.socket]) takenDown = undefined;
        break;
      case 'magnet': {
        const to = up ? landing(h.x, h.y) : undefined;
        if (to) putMagnet(to.wire, to.t, h.magnet);
        else if (h.magnet && (up && h.moved)) remove(h.magnet);
        break;
      }
    }
    if (e.pointerType === 'touch') hover = hoverAt = undefined;
    else hover = hoverAt && under(hoverAt.x, hoverAt.y);
    showCursor();
  };
  canvas.onpointerup = letGoOf;
  canvas.onpointercancel = letGoOf;
  canvas.onpointerleave = () => {
    if (!hands.size) hover = hoverAt = undefined;
  };
  canvas.oncontextmenu = (e) => e.preventDefault();
  off.onpointerenter = () => (chosenTill = Infinity);
  off.onpointerleave = () => choose();
  off.onclick = () => {
    if (!chosen) return;
    const name = named(chosen);
    const { socket, length } = chosen;
    takenDown = { socket, length, magnets: magnets().filter((m) => Math.floor(m.wire / 3) === socket).map(({ wire, at }) => ({ wire, at })) };
    unstring(socket);
    tell(`${name} taken down · click its plate to put it back`);
  };

  // ---- Pace ----

  let paceShown = settings.pace;
  function step(by: number) {
    settings.pace = (settings.pace + by + PACES.length) % PACES.length;
    save(STORE, settings);
    learn(LEARN.pace);
    tell(`${PACE_NAMES[settings.pace]} · scroll to change`);
    paceEl.ariaLabel = `Pace: ${PACE_NAMES[settings.pace].toLowerCase()}`;
    next = Math.floor(beatHeard() * per()) + 1;
  }
  let wheelSum = 0;
  let wheelAt = 0;
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const now = clock();
    if (now - wheelAt > 0.35) wheelSum = 0;
    wheelAt = now;
    wheelSum += e.deltaY;
    // One notch, or a short swipe on a pad, is one step: down is faster, as more strokes come.
    if (Math.abs(wheelSum) < 40) return;
    const by = Math.sign(wheelSum);
    wheelSum = 0;
    if (settings.pace + by < 0 || settings.pace + by >= PACES.length) return;
    step(by);
  };
  canvas.addEventListener('wheel', onWheel, { passive: false });
  paceEl.addEventListener('wheel', onWheel, { passive: false });
  paceEl.onclick = () => step(1);
  paceEl.onpointerenter = () => {
    onPace = true;
    told.till = 0;
  };
  paceEl.onpointerleave = () => (onPace = false);
  pedalEl.onclick = () => pedal();
  pedalEl.onpointerenter = () => {
    onPedal = true;
    told.till = 0;
  };
  pedalEl.onpointerleave = () => (onPedal = false);
  // A swipe on the dial with a finger changes it too.
  let swipe: number | undefined;
  paceEl.onpointerdown = (e) => e.pointerType === 'touch' && (swipe = e.clientY);
  paceEl.onpointermove = (e) => {
    if (swipe === undefined || Math.abs(e.clientY - swipe) < 24) return;
    const by = e.clientY > swipe ? 1 : -1;
    swipe = e.clientY;
    if (settings.pace + by >= 0 && settings.pace + by < PACES.length) step(by);
  };
  paceEl.onpointerup = paceEl.onpointercancel = () => (swipe = undefined);

  // ---- Keys ----

  /** The chord whose root is nearest a note. */
  function chordFor(pitch: number) {
    let best: Chord | undefined;
    const far = (c: Chord) => {
      const d = (((pitch - c.pitch) % 12) + 12) % 12;
      return Math.min(d, 12 - d) + Math.abs(pitch - c.pitch) / 1000;
    };
    for (const c of strung()) if (!best || far(c) < far(best)) best = c;
    return best;
  }
  function hold(key: string, pitch: number) {
    const c = chordFor(pitch);
    if (!c) return;
    const fresh = !holding();
    keyed.delete(key);
    keyed.set(key, c.socket);
    if (fresh) press();
    else accent = true;
  }

  // ---- Picture ----

  /** What each wire shows of its last kick, and each socket's felt of its last chug. */
  const struck = Array.from({ length: WIRES }, () => ({ time: -9, at: 0.5, kick: 0, force: 0, mute: 0, accent: false }));
  const shake = [0, 0, 0, 0];
  let pickFlash = 0;
  /** The pick as drawn: how far down it is, and where it was last, for its blur. */
  const shown = { down: 0, x: 0, y: 0, there: 0, chord: -1 };
  const ghosts = new Map<Looped, { down: number; x: number; y: number }>();
  /** The pick's place across a chord at a beat: it swings down on each stroke of the grid and up on the next, fast through the wires. */
  function swing(c: Chord, s: number, zone: Zone, beat: number, p: number) {
    const { o, d, n } = frame(LAYOUT, c.socket);
    const w = aside(LAYOUT, c.length, Math.max(0, s));
    const [lo, hi] = zone === 'one' ? [w, w] : zone === 'two' ? [0, w] : [-w, w];
    const phi = beat * p;
    const u = -Math.sin(Math.PI * phi);
    // On-beat downstrokes swing a little wider.
    const wide = 1 + 0.14 * (0.5 + 0.5 * Math.cos((2 * Math.PI * phi) / p));
    const amp = ((hi - lo) / 2 + 26 * U) * wide;
    const y = (lo + hi) / 2 + amp * Math.sign(u) * Math.abs(u) ** 0.62;
    const cx = o.x + d.x * s + n.x * y;
    const cy = o.y + d.y * s + n.y * y;
    // Its tip leans the way it is going, as a wrist turns.
    const going = -Math.cos(Math.PI * phi);
    const m = (lo + hi) / 2;
    return { x: cx, y: cy, n, d, going, mid: { x: o.x + d.x * s + n.x * m, y: o.y + d.y * s + n.y * m }, reach: amp };
  }
  /** Where a loop's ghost pick is at a beat, and how far down: it blends from the stroke it last played to the next. */
  function ghostAt(loop: Looped, beat: number) {
    const sorted = loop.strokes;
    if (!sorted.length) return undefined;
    const wb = within(loop, beat);
    let prev = sorted[sorted.length - 1];
    let prevBeat = prev.beat - loop.beats;
    let nxt = sorted[0];
    let nextBeat = nxt.beat + loop.beats;
    for (const s of sorted) {
      if (s.beat <= wb + 1e-9) [prev, prevBeat] = [s, s.beat];
      else {
        [nxt, nextBeat] = [s, s.beat];
        break;
      }
    }
    const p = prev.per;
    const near = Math.min(wb - prevBeat, nextBeat - wb);
    const cp = chords[prev.socket];
    const cn = chords[nxt.socket];
    if (!cp && !cn) return undefined;
    const f = cp && cn ? smooth(((wb - prevBeat) / Math.max(1e-3, nextBeat - prevBeat) - 0.3) / 0.5) : cp ? 0 : 1;
    const A = cp ? swing(cp, prev.s * cp.length, prev.zone, beat, p) : undefined;
    const B = cn ? swing(cn, nxt.s * cn.length, nxt.zone, beat, nxt.per) : undefined;
    const mix = (u: number, v: number) => u + (v - u) * f;
    const P = A && B ? { x: mix(A.x, B.x), y: mix(A.y, B.y), n: { x: mix(A.n.x, B.n.x), y: mix(A.n.y, B.n.y) }, going: mix(A.going, B.going) } : (A ?? B)!;
    return { ...P, per: p, down: smooth((0.55 / p - near) / (0.25 / p)) };
  }
  /** A fainter copy of a pick, where it was a moment ago: only while it is down. */
  const echo = (look: ThingLook, j: number, down: number): ThingLook => ({ ...look, there: look.there * down * [0, 0.32, 0.18, 0.09][j], lift: look.lift + 2 });
  function pickLook(x: number, y: number, vx: number, vy: number, n: Point, going: number, down: number, tint: [number, number, number, number], there: number): ThingLook {
    // Its tip leans the way it is going, about twenty degrees, so a downstroke and an upstroke look different.
    const lean = 0.36 * going;
    const turn = Math.atan2(-n.x, n.y) + lean;
    // Its blur, in its own units, as far as it moves in about a hundredth of a second.
    const [c, s] = [Math.cos(-turn), Math.sin(-turn)];
    const k = calm ? 0 : 0.011 / PICK;
    let bx = (vx * c - vy * s) * k;
    let by = (vx * s + vy * c) * k;
    const long = Math.hypot(bx, by);
    if (long > 1.3) [bx, by] = [(bx * 1.3) / long, (by * 1.3) / long];
    // Lifted it is smaller, paler and high over its shadow; down on the wires it is whole, and its shadow tucks in.
    return { x, y, turn, size: PICK * (0.84 + 0.22 * down), kind: KIND.pick, hand: down, lift: 3 + 44 * (1 - down), there: there * (0.42 + 0.58 * down), tint, more: [bx, by, 0, 0] };
  }

  let marks: HTMLElement[] = [];
  function name() {
    const want = settings.names === 'all' ? strung().length : 0;
    while (marks.length < want) {
      const m = document.createElement('span');
      labels.append(m);
      marks.push(m);
    }
    while (marks.length > want) marks.pop()!.remove();
    marks.forEach((m, i) => {
      const c = strung()[i];
      const root = wiresOf(c)[0];
      const { d } = frame(LAYOUT, c.socket);
      if (m.textContent !== named(c)) m.textContent = named(c);
      const { x, y } = even.shown(root.bx + d.x * 34 * U, root.by + d.y * 34 * U);
      m.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
    });
  }

  // ---- The readout ----

  /** With nothing under the hand: the next thing to learn, until each has been done once. */
  function coach() {
    if (film || !document.body.classList.contains('awake') || document.body.classList.contains('fresh')) return '';
    const hold = finger ? 'Hold a finger' : 'Hold the button';
    if (!(learned.bits & LEARN.hold)) return `${hold} on the wires to play in time`;
    if (!(learned.bits & LEARN.felt)) return `${hold} on the felt to chug`;
    if (!(learned.bits & LEARN.pedal)) {
      if (!keeping(history, beatHeard())) return `${hold} on the wires, then tap the pedal to keep it`;
      return finger ? 'Tap the pedal to keep what you played' : 'Tap the pedal, or Space, to keep what you played';
    }
    if (!(learned.bits & LEARN.accent)) return finger ? 'Touch down between beats for an accent' : 'Press between beats for an accent';
    if (!(learned.bits & LEARN.scratch)) return finger ? 'Hold two fingers to scratch, for funk' : 'Hold the right button to scratch, for funk';
    if (!(learned.bits & LEARN.pace)) return finger ? 'Swipe the dial to play faster' : 'Scroll to play faster';
    if (!(learned.bits & LEARN.retune)) return "Drag a chord's brass peg to change it";
    if (!(learned.bits & LEARN.magnet)) return 'Drag a magnet onto a wire to make it sing';
    return '';
  }
  const prefix = (c: Chord | undefined, text: string) => (settings.names === 'all' && c ? `${named(c)} · ${text}` : text);
  function words(now: number) {
    if (now < told.till) return told.text;
    const h = [...hands.values()].at(-1);
    if (h?.has === 'peg') return prefix(h.chord, 'Shorter is higher');
    if (h?.has === 'socket') return h.length ? 'Let go to string a chord' : 'Drag out along the felt';
    if (h?.has === 'magnet') {
      const to = landing(h.x, h.y);
      if (!to) return h.magnet ? 'Let go to put it back' : 'Bring it onto a wire';
      const n = harmonicAt(to.t).n;
      return n === 1 ? 'Its own note' : n === 2 ? 'The octave' : n === 3 ? 'The twelfth' : n === 4 ? 'Two octaves up' : 'The third above';
    }
    const hold = holding();
    if (hold) {
      const a = aim();
      if (!a) return 'Rest';
      return prefix(a.chord, hold.scratch ? 'Scratch' : ZONE_PLAYING[a.zone]);
    }
    if (onChip) {
      const { part, x } = onChip;
      if (x) return `Take ${called(part)} away`;
      return part.mute ? `${called(part)} is silent · click to bring it back`.replace(/^./, (c) => c.toUpperCase()) : `Click to silence ${called(part)}`;
    }
    if (onPedal) return pending ? `Keeping until the end of bar ${pending.to - pending.from}` : !keeping(history, beatHeard()) ? 'Play something first' : parts.length >= MOST ? `Keep it in place of loop ${(loops()[0]?.slot ?? 0) + 1}` : `Keep the last ${bars()} as a loop`;
    if (onPace) return `${PACE_NAMES[settings.pace]} · scroll to change`;
    if (!hover) {
      if (feedingBack()) return 'Feeding back';
      return coach();
    }
    switch (hover.is) {
      case 'chord':
        return prefix(hover.chord, ZONE_HOVER[hover.zone]);
      case 'peg':
        return prefix(hover.chord, 'Drag to change this chord · shorter is higher');
      case 'socket':
        return takenDown?.socket === hover.socket ? 'Click to put the chord back · drag out for a new one' : 'Drag out to string a chord here';
      case 'magnet':
        return 'Slide to change its note · pull off to put it back';
      case 'dock':
        return magnets().length < MAGNETS ? 'Drag a magnet onto a wire to make it sing' : 'Both magnets are out';
    }
  }
  /** "the last 2 bars", as the pedal would keep them now. */
  function bars() {
    const k = keeping(history, beatHeard());
    const n = k ? k.to - k.from : 0;
    return n === 1 ? 'bar' : `${n} bars`;
  }
  /** Left ringing under a hot amp, your wires bloom. */
  let bloomed = 0;
  const feedingBack = () => clock() - bloomed < 0.5;

  tune();
  begin(0);

  return {
    settings, defaults: DEFAULTS, store: STORE, groups: GROUPS, scope, settles: 1,
    changed(which) {
      if (!which || ['key', 'scale', 'octave', 'temperament'].includes(which)) tune();
      pushSound();
      show();
      shell.renamed();
    },
    hint() {
      return {
        mouse: 'Hold the button on the wires to play in time: the felt chugs, the steel rings. Tap the pedal to keep it.',
        touch: 'Hold a finger on the wires to play in time: the felt chugs, the steel rings. Tap the pedal to keep it.',
      };
    },
    reset() {
      Object.assign(settings, DEFAULTS);
      hands.clear();
      keyed.clear();
      history = [];
      tune();
      begin(beatNow());
    },
    wake() {
      pushSound();
      for (let i = 0; i < chords.length; i++) say(i);
      magnets().forEach(sing);
      const now = beatNow();
      for (const l of loops()) {
        l.next = Math.max(l.next, now);
        l.ringing.clear();
      }
      show();
    },
    layout() {
      scene.resize();
    },
    play: run,
    keys: {
      note: (key, midi) => hold(key, tuning.tune(midi)),
      place(key, col, row) {
        hold(key, tuning.note(Math.max(0, col + row * tuning.size)).pitch);
      },
      shift: () => ({ col: 0, row: 0 }),
      up(key) {
        if (!keyed.delete(key)) return;
        lift();
      },
      shape() {},
      bend(semitones) {
        wheel = semitones;
        pushSound();
      },
      // The space bar is the loop pedal's foot: holding already lets the wires ring.
      setPedal(on) {
        if (on) pedal();
      },
      silence() {
        keyed.clear();
        lift();
      },
      release(which = () => true) {
        for (const key of [...keyed.keys()]) if (which(key)) this.up(key);
      },
    },
    draw(dt) {
      const now = clock();
      const heard = heardTime();
      const beat = beatHeard();
      if (synth.running) live(synth.time + AHEAD);
      const detail = synth.detail;
      const hot = detail?.[0] ?? 0;
      if (now > chosenTill && !hands.size) chosen = undefined;

      // Strokes now heard kick their wires, flash where the pick met them, and a chug shakes the felt.
      kicks = kicks.filter((k) => {
        if (k.time > heard) return true;
        const c = chords[k.socket];
        if (!c) return false;
        const ends = wiresOf(c);
        for (const { wire, delay } of k.wires) {
          const at = clamp(k.s / lengthOf(ends[wire % 3]), 0.03, 0.97);
          Object.assign(struck[wire], { time: k.time + delay, at, kick: (k.down ? -1 : 1) * (k.mute > 0.9 ? 1.6 : k.mute > 0.5 ? 2.6 : 6) * U * (0.5 + k.force), force: k.force, mute: k.mute, accent: k.accent });
        }
        if (k.mute > 0.5 && k.mute < 0.9) shake[k.socket] = Math.max(shake[k.socket], 0.5 + 0.5 * k.force);
        if (k.live) pickFlash = k.accent ? 1.6 : k.mute > 0.9 ? 0.3 : 0.8;
        return false;
      });
      for (let i = 0; i < shake.length; i++) shake[i] *= Math.exp(-dt * 14);
      pickFlash *= Math.exp(-dt * 16);

      const { width: W, height: H } = STAGE;
      // The lamp drifts a little, so that glints slide slowly along the wires even when nothing moves.
      const drift = calm ? 0 : now;
      const lights: [number, number, number][] = [
        [W * (0.34 + 0.08 * Math.sin(drift * 0.05)), H * (0.28 + 0.07 * Math.sin(drift * 0.037 + 1)), W * 0.36],
        [W * 0.98, H * 0.9, W * 0.45],
        [W * 0.42, H * 1.25, W * 0.2],
      ];

      const hold = holding();
      const a = aim();
      const hint = !hands.size || hold ? a : undefined;
      const looks: WireLook[] = [];
      const under_: ThingLook[] = [];
      const over_: ThingLook[] = [];
      const sungOn = new Map(magnets().map((m) => [m.wire, m]));
      /** How much each socket's felt is lit, as the pick over it would chug. */
      const feltLit = [0, 0, 0, 0];
      let liveRing = 0;
      for (let socket = 0; socket < chords.length; socket++) {
        const c = chords[socket];
        const { o, d } = frame(LAYOUT, socket);
        const plateAt = { x: o.x - d.x * 14 * U, y: o.y - d.y * 14 * U };
        const turn = (LAYOUT.sockets[socket] * Math.PI) / 180;
        const h = [...hands.values()].at(-1);
        const sock = (hover?.is === 'socket' && hover.socket === socket) || (h?.has === 'socket' && h.socket === socket) ? 1 : 0;
        under_.push({ ...plateAt, turn, size: 34 * U, kind: c ? KIND.plate : KIND.socket, hand: c ? 0 : sock, lift: 1, there: 1, tint: NONE, more: NONE });
        // A chord being strung from an empty socket, at the length it will have.
        const draft = h?.has === 'socket' && h.socket === socket && h.length ? h.length : 0;
        if (!c && !draft) continue;
        const length = c?.length ?? draft;
        const ends = strands(LAYOUT, socket, length);
        const pegHand = (h?.has === 'peg' && h.chord === c) || (hover?.is === 'peg' && hover.chord === c) ? 1 : 0;
        ends.forEach((w, k) => {
          const wire = socket * 3 + k;
          const level = c ? Math.max(detail?.[1 + wire * 2] ?? 0, detail?.[1 + LOOPED(wire) * 2] ?? 0) : 0;
          if (c) liveRing = Math.max(liveRing, detail?.[1 + wire * 2] ?? 0);
          const held = detail?.[2 + LOOPED(wire) * 2] ?? 0;
          const long = Math.sqrt(lengthOf(w) / 800);
          const swing = Math.min(18 * U, 46 * U * Math.max(0, level - held * 1.4) ** 0.75 * long) * (calm ? 0.3 : 1);
          const sing = sungOn.has(wire) ? Math.min(12 * U, 70 * U * held ** 0.85 * long) * (calm ? 0.3 : 1) : 0;
          // Only a hard-pushed amp makes wires glow, and only those it hears.
          const heat = 0.7 * clamp((hot - 0.6) / 0.4) ** 1.4 * clamp(level * 10) ** 0.6;
          const st = struck[wire];
          const age = Math.max(0, heard - st.time);
          // The wires a press would hit shine; the other chords fall back a little.
          const lit = !hint ? 0 : hint.chord !== c ? -1 : REACH[hint.zone].includes(k) ? (hold ? 0.6 : 1) : 0;
          if (hint && hint.chord === c && hint.zone === 'chug') feltLit[socket] = hold ? 1 : 0.7;
          // An accent flashes brightest; a scratch only flicks.
          const glint = st.accent ? 1.7 : st.mute > 0.9 ? 0.6 : st.force;
          looks.push({
            ...w, thick: [5.6, 4.6, 3.6][k] * U, hint: lit, wound: k < 2 ? 1 : 0, there: c ? 1 : 0.45,
            swing, n: sungOn.get(wire)?.n ?? 1, sing, heat, at: st.at, kick: calm || age > 1 ? 0 : st.kick, age, flash: age < 0.4 ? glint * Math.exp(-age * 16) : 0,
            mute: age < 0.6 ? st.mute : 0,
          });
          const end = { x: w.bx, y: w.by };
          if (k === 0) over_.push({ ...end, turn, size: 15 * U, kind: KIND.peg, hand: pegHand, lift: 4, there: c ? 1 : 0.6, tint: NONE, more: NONE });
          else over_.push({ ...end, turn, size: 9.5 * U, kind: KIND.post, hand: 0, lift: 3, there: c ? 1 : 0.6, tint: NONE, more: NONE });
        });
      }
      if (liveRing > 0.02 && !hold && hot > 0.55 && settings.feedback > 0.3) bloomed = now;

      // The pedal: its light blinks on every beat while loops play, brightest on the first of a bar, and fast while it is
      // keeping. Its row of small lights shows how many bars a press would keep.
      const counting = loops().some((l) => gains[l.slot + 2]) || !!hold;
      const tick = counting ? Math.exp(-(beat - Math.floor(beat)) * 9) * (Math.floor(beat + 1e-6) % BAR === 0 ? 1 : 0.45) : 0;
      const lit = pending ? (Math.floor(now * 4) % 2 ? 1 : 0.25) : Math.max(0.12, Math.exp(-(now - keptAt) * 3), tick);
      const ready = pending ?? (synth.running ? keeping(history, beat) : undefined);
      under_.push({ x: PEDAL.x, y: PEDAL.y, turn: 0, size: PEDAL.w / 2, kind: KIND.pedal, hand: onPedal ? 1 : 0, lift: 6, there: 1, tint: NONE, more: [lit, now - keptAt < 0.15 ? 1 : 0, ready ? ready.to - ready.from : 0, 0] });
      paceShown += (settings.pace - paceShown) * (1 - Math.exp(-dt * 14));
      const pointing = DIAL_AT[0] + (DIAL_AT[2] - DIAL_AT[0]) * (paceShown / 2);
      under_.push({ x: DIAL.x, y: DIAL.y, turn: 0, size: DIAL.r / 0.66, kind: KIND.dial, hand: onPace ? 1 : 0, lift: 5, there: 1, tint: NONE, more: [pointing, settings.pace, 0, 0] });
      under_.push({ x: DOCK.x, y: DOCK.y, turn: 0, size: DOCK.w / 2, kind: KIND.dock, hand: hover?.is === 'dock' ? 1 : 0, lift: 3, there: 1, tint: NONE, more: NONE });

      // Magnets: on their wires, in a hand, or lying in the dock.
      const held = [...hands.values()].find((h) => h.has === 'magnet');
      const carried = held?.has === 'magnet' && held.moved ? held : undefined;
      for (const m of magnets()) {
        if (carried?.magnet === m) continue;
        const p = placeOf(m);
        if (!p) continue;
        const sing = clamp((detail?.[2 + LOOPED(m.wire) * 2] ?? 0) * 14);
        const dim = (gains[m.slot + 2] ? 1 : 0.45) * (pointed && pointed !== m ? 0.6 : 1);
        over_.push({ x: p.x, y: p.y, turn: p.turn, size: MAGNET_SIZE, kind: KIND.magnet, hand: hover?.is === 'magnet' && hover.magnet === m ? 1 : 0, lift: 8, there: dim, tint: [...TINTS[m.slot], 1], more: [sing, 0, 0, 0] });
      }
      const inDock = docked();
      if (carried && !carried.magnet) inDock.pop();
      for (const p of inDock) over_.push({ ...p, turn: 0, size: MAGNET_SIZE, kind: KIND.magnet, hand: hover?.is === 'dock' ? 1 : 0, lift: 3, there: 1, tint: NONE, more: NONE });
      if (carried) {
        const to = landing(carried.x, carried.y);
        const on = to && (() => {
          const c = chords[Math.floor(to.wire / 3)]!;
          const w = wiresOf(c)[to.wire % 3];
          const t = harmonicAt(to.t).t;
          return { x: w.ax + (w.bx - w.ax) * t, y: w.ay + (w.by - w.ay) * t, turn: Math.atan2(-(w.bx - w.ax), w.by - w.ay) };
        })();
        const tint: [number, number, number, number] = carried.magnet ? [...TINTS[carried.magnet.slot], 1] : NONE;
        if (on) over_.push({ ...on, size: MAGNET_SIZE, kind: KIND.magnet, hand: 0, lift: 8, there: 0.5, tint, more: NONE });
        over_.push({ x: carried.x, y: carried.y, turn: on?.turn ?? 0, size: MAGNET_SIZE * 1.08, kind: KIND.magnet, hand: 1, lift: 26, there: 1, tint, more: NONE });
      }

      // The ghost picks of the loops, each swinging over what it plays, down where it struck and lifted through its rests.
      for (const loop of loops()) {
        const g = ghosts.get(loop) ?? { down: 0, x: 0, y: 0 };
        ghosts.set(loop, g);
        const P = ghostAt(loop, beat);
        if (!P) continue;
        const playing = !!gains[loop.slot + 2] && beat >= loop.begin - 1;
        g.down += ((playing ? P.down : 0) - g.down) * (1 - Math.exp(-dt * 30));
        const [vx, vy] = dt > 0 ? [(P.x - g.x) / dt, (P.y - g.y) / dt] : [0, 0];
        Object.assign(g, { x: P.x, y: P.y });
        const tint: [number, number, number, number] = gains[loop.slot + 2] ? [...TINTS[loop.slot], 0.6] : [0.5, 0.5, 0.52, 0.9];
        const there = (pointed && pointed !== loop ? 0.25 : pointed === loop ? 0.9 : 0.6) * (gains[loop.slot + 2] ? 1 : 0.6);
        for (let j = ECHOES; j >= 1 && !calm; j--) {
          const E = ghostAt(loop, beat - (j * 0.022) / P.per);
          if (E) over_.push(echo(pickLook(E.x, E.y, 0, 0, E.n, E.going, g.down, tint, there), j, g.down));
        }
        over_.push(pickLook(P.x, P.y, vx, vy, P.n, P.going, g.down, tint, there));
      }
      for (const g of ghosts.keys()) if (!parts.includes(g)) ghosts.delete(g);

      // Your pick: over a chord, swinging in time, lifted until you hold it down. Its path across the chord is a faint
      // groove, and its last moments trail behind it while it is down.
      const mine = a && (hold || hover?.is === 'chord' || keyed.size) ? swing(a.chord, a.s, a.zone, beat, per()) : undefined;
      const wantDown = hold && a ? 1 : 0;
      shown.down += (wantDown - shown.down) * (1 - Math.exp(-dt * 40));
      shown.there += ((mine ? 1 : 0) - shown.there) * (1 - Math.exp(-dt * 18));
      if (mine) {
        const jump = shown.chord !== a!.chord.socket;
        const [vx, vy] = dt > 0 && !jump ? [(mine.x - shown.x) / dt, (mine.y - shown.y) / dt] : [0, 0];
        Object.assign(shown, { x: mine.x, y: mine.y, chord: a!.chord.socket });
        under_.push({ ...mine.mid, turn: Math.atan2(mine.n.y, mine.n.x), size: mine.reach, kind: KIND.track, hand: shown.down, lift: 0, there: shown.there, tint: NONE, more: [(1.4 * U) / mine.reach, 0, 0, 0] });
        if (hold?.scratch) {
          // The other hand lies across the wires further out, so they cannot ring.
          const { d } = frame(LAYOUT, a!.chord.socket);
          const out = Math.min(a!.s + 170 * U, a!.chord.length - 20 * U);
          const { o } = frame(LAYOUT, a!.chord.socket);
          over_.push({ x: o.x + d.x * out, y: o.y + d.y * out, turn: (LAYOUT.sockets[a!.chord.socket] * Math.PI) / 180, size: 80 * U, kind: KIND.palm, hand: 0, lift: 0, there: shown.down, tint: NONE, more: NONE });
        }
        for (let j = ECHOES; j >= 1 && !calm; j--) {
          const E = swing(a!.chord, a!.s, a!.zone, beat - (j * 0.022) / per(), per());
          over_.push(echo(pickLook(E.x, E.y, 0, 0, E.n, E.going, shown.down, NONE, shown.there), j, shown.down));
        }
        const look = pickLook(mine.x, mine.y, vx, vy, mine.n, mine.going, shown.down, NONE, shown.there);
        look.more[2] = pickFlash * shown.down;
        over_.push(look);
      } else {
        shown.chord = -1;
        // Held over bare slate it rests: the pick still shows, lifted, where the hand is.
        if (hold && hoverAt && !keyed.size) over_.push(pickLook(hoverAt.x, hoverAt.y, 0, 0, { x: 0, y: 1 }, 0, 0, NONE, 0.7));
      }
      canvas.classList.toggle('picking', !!mine && !finger);

      scene.draw(dt, now, hot, lights, shake, feltLit, (((beat % BAR) + BAR) % BAR) / BAR, looks, under_, over_);

      // The × beside a chord's peg, the chips of what is kept, and the buttons over the pedal and the dial.
      const { scale } = even.frame();
      off.hidden = !chosen || hands.size > 0;
      if (chosen) {
        // Out past the peg, well clear of it, or to its side if that is off the stage.
        const root = wiresOf(chosen)[0];
        const { d, n } = frame(LAYOUT, chosen.socket);
        let [px, py] = [root.bx + d.x * 82 * U, root.by + d.y * 82 * U];
        if (px < 30 * U || px > STAGE.width - 30 * U || py < 30 * U) [px, py] = [root.bx - n.x * 74 * U, root.by - n.y * 74 * U];
        const { x, y } = even.shown(px, py);
        // It is drawn half its size left and down of where it is put.
        off.style.translate = `${x.toFixed(1)}px ${(y - off.offsetHeight).toFixed(1)}px`;
      }
      const place = (el: HTMLElement, x: number, y: number, w: number, h: number) => {
        const p = even.shown(x - w / 2, y - h / 2);
        Object.assign(el.style, { translate: `${p.x.toFixed(1)}px ${p.y.toFixed(1)}px`, width: `${(w * scale).toFixed(1)}px`, height: `${(h * scale).toFixed(1)}px` });
      };
      place(pedalEl, PEDAL.x, PEDAL.y, PEDAL.w, PEDAL.h);
      place(paceEl, DIAL.x, DIAL.y, DIAL.r * 2.4, DIAL.r * 2.4);
      [...paceEl.children].forEach((m, i) => m.classList.toggle('on', i === settings.pace));
      const row = even.shown(ROW.x, ROW.y);
      rowEl.style.translate = `${row.x.toFixed(1)}px ${row.y.toFixed(1)}px`;
      for (const [p, chip] of chips) {
        chip.classList.toggle('off', !gains[p.slot + 2]);
        (chip.firstChild as HTMLElement).ariaLabel = `${p.mute ? 'Bring back' : 'Silence'} ${called(p)}`;
        if (p.kind !== 'loop') continue;
        const bar = Math.floor((within(p, beat) - p.start) / BAR);
        [...chip.querySelectorAll('b')].forEach((b, i) => b.classList.toggle('on', i === bar && beat >= p.begin - 1e-6));
      }
      // Under the pedal: the strokes it would keep, eighth by eighth, a bar to a group.
      const k = onPedal && !pending ? keeping(history, beat) : undefined;
      previewEl.hidden = !k;
      if (k) {
        const cells: string[] = [];
        for (let b = k.from; b < k.to; b++) {
          let group = '';
          for (let e = 0; e < 8; e++) {
            const [lo, hi] = [b * BAR + e / 2, b * BAR + (e + 1) / 2];
            const hit = history.some((s) => s.beat >= lo - 1e-9 && s.beat < hi - 1e-9);
            group += hit ? '<b></b>' : '<i></i>';
          }
          cells.push(`<span>${group}</span>`);
        }
        const html = cells.join('');
        if (previewEl.innerHTML !== html) previewEl.innerHTML = html;
        const p = even.shown(PEDAL.x, PEDAL.y + PEDAL.h / 2 + 14 * U);
        previewEl.style.translate = `${p.x.toFixed(1)}px ${p.y.toFixed(1)}px`;
      }
      name();
    },
    readout(now) {
      const text = words(now);
      readoutEl.classList.toggle('coach', text !== '' && text === coach());
      return text;
    },
    letGo() {
      hands.clear();
      keyed.clear();
      lift();
      hover = hoverAt = undefined;
      onPedal = onPace = false;
      showCursor();
    },
    stop() {
      this.letGo();
      empty();
      send({ type: 'panic' });
    },
    keep: () => ({
      pace: settings.pace,
      chords: chords.map((c) => (c ? short(c.length, 2) : null)),
      loops: loops().map(({ slot, mute, solo, start, beats, strokes }) => ({
        slot, mute, solo, start: phase(start, beats), beats,
        strokes: strokes.map((s) => ({ beat: short(s.beat - start, 4), socket: s.socket, zone: s.zone, scratch: s.scratch, accent: s.accent, down: s.down, per: s.per, s: short(s.s, 3) })),
      })),
      magnets: magnets().map(({ slot, mute, solo, wire, at }) => ({ slot, mute, solo, wire, at })),
    }),
    open(kept) {
      const { pace, chords: saved, loops: held, magnets: drones } = obj(kept);
      this.letGo();
      empty();
      history = [];
      settings.pace = whole(pace, 0, PACES.length - 1, settings.pace);
      const lengths = Array.isArray(saved) ? saved : [];
      for (let i = 0; i < chords.length; i++) {
        const v = lengths[i];
        if (typeof v === 'number' && Number.isFinite(v)) string(i, v);
        else if (chords[i]) unstring(i);
      }
      const now = beatNow();
      const zones: Zone[] = ['chug', 'chord', 'two', 'one'];
      for (const { slot, mute, solo, ...l } of slotted([...list(held, MOST), ...list(drones, MAGNETS)])) {
        if (parts.length >= MOST) break;
        if ('wire' in l) {
          const wire = whole(l.wire, 0, WIRES - 1);
          if (magnets().length >= MAGNETS || magnets().some((m) => m.wire === wire)) continue;
          const node = harmonicAt(num(l.at, 0, 1, 0.5));
          const m: Magnet = { kind: 'magnet', slot, mute, solo, wire, at: node.t, n: node.n, start: 0, beats: BAR };
          parts.push(m);
          sing(m);
          continue;
        }
        const beats = [4, 8, 16].includes(l.beats as number) ? (l.beats as number) : 0;
        if (!beats) continue;
        const strokes: Stroke[] = list(l.strokes, 1024).flatMap((s) => {
          const zone = zones.find((z) => z === s.zone);
          if (!zone || typeof s.beat !== 'number') return [];
          const p = PACES.includes(s.per as number) ? (s.per as number) : 2;
          return [{ beat: num(s.beat, 0, beats - 1e-6), socket: whole(s.socket, 0, chords.length - 1), zone, scratch: s.scratch === true, accent: s.accent === true, down: s.down !== false, per: p, s: num(s.s, 0, 1, 0.3) }];
        });
        if (!strokes.length) continue;
        const start = num(l.start, 0, beats);
        parts.push({ kind: 'loop', slot, mute, solo, start, beats, begin: now, next: now, ringing: new Set(), strokes: strokes.map((s) => ({ ...s, beat: s.beat + start })).sort((a, b) => a.beat - b.beat) });
      }
      show();
    },
  };
}
