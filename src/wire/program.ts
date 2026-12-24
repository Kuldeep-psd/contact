import { Note } from 'tonal';
import { list, mixed, num, obj, phase, short, slotted, whole } from '../arrangement';
import { calm, narrow } from '../device';
import type { Program, Shell } from '../program';
import { Scope, TRAIL_COLOURS } from '../scope';
import { load, save } from '../settings';
import { even, STAGE, view } from '../stage';
import { SOURCES } from '../synth/instrument';
import { Timeline } from '../timeline';
import { Tuning } from '../tuning';
import { INSTRUMENTS, KINDS, PULSES, STRINGS, WIRES, type WireEvent } from './events';
import { MAGNET, Scene, type MagnetLook, type PostLook, type StrumLook, type WireLook } from './scene';
import { DEFAULTS, GROUPS, STORE } from './settings';
import { LEAST, ROOT, START, START_MAGNETS, START_STRUMS } from './start';
import { along, type Dot, GROOVES, keepable, MOST_BEATS, type Move, phrase, RATES, strokesAlong, type Strum, Strums, swept, texture, tightened } from './strums';
import { above, crossing, harmonicAt, lengthOf, Magnets, nearest, snap, type Magnet, type Wire } from './wires';

const canvas = document.querySelector<HTMLCanvasElement>('#wire canvas')!;
const labels = document.querySelector<HTMLElement>('#wire .names')!;
const signsEl = document.getElementById('magnet-signs')!;
const off = document.getElementById('wire-off') as HTMLButtonElement;
const readoutEl = document.getElementById('readout')!;

type Point = { x: number; y: number };
type Ends = { ax: number; ay: number; bx: number; by: number };
/** What a hand has hold of. `down` is where it came down in the window, `last` where it was a moment ago, on the stage. */
type Hand = { from: Point; down: Point; last: Point; at: number; x: number; y: number; moved: boolean; finger: boolean; trail: Dot[] } & (
  /** `across`: laying a wire, which it does once held still a moment, or at once with Shift. Until then it strums. */
  | { has: 'ground'; across: boolean }
  | { has: 'strum' }
  | { has: 'line'; strum: Strum }
  | { has: 'wire'; wire: Wire; t: number; aside: number; lifted: boolean; was: Ends }
  | { has: 'post'; wire: Wire; end: 'a' | 'b'; was: Ends }
  | { has: 'magnet'; magnet: Magnet; away: boolean }
);
/** What the picture keeps of a wire: how hard it was last plucked and when, the way its ends are still settling, and how much a hand on it as it was struck keeps it from swinging. */
type Look = { kick: number; since: number; give: Ends; gave: number; soft: number };

/**
 * Each sound's strings, by pitch: how thick (in thousandths of an inch, the lowest and highest a set has), whether wound below
 * a pitch, and the colour of plain and of wound ones. An electric's nickel; an acoustic's heavier phosphor bronze; a sitar's
 * thin steel, with brass below.
 */
const SETS = [
  { gauge: [46, 10], wound: 53, plain: [1, 1, 1.02], low: [0.98, 0.98, 1] },
  { gauge: [53, 12], wound: 56, plain: [1, 0.99, 0.96], low: [1.18, 0.83, 0.55] },
  { gauge: [20, 10], wound: 0, plain: [1.03, 1, 0.94], low: [1.14, 0.93, 0.58] },
] as const;
/** A string's look for a pitch, as the stage is now each sound's by `look`. */
function stringOf(pitch: number, look: number[]) {
  let thick = 0;
  let wound = 0;
  const metal: [number, number, number] = [0, 0, 0];
  SETS.forEach((set, i) => {
    const w = look[i];
    if (!w) return;
    const [lo, hi] = set.gauge;
    const gauge = hi * (lo / hi) ** clamp((64 - pitch) / 24, 0, 1.3);
    // Thick strings drawn not quite as much thicker as they are, so that none is lost and none is a bar.
    thick += w * Math.min(1.9, (gauge / 20) ** 0.6) * (i === 2 ? 0.85 : 1);
    const is = set.wound ? clamp((set.wound - pitch) / 2) : 0;
    wound += w * is;
    // A sitar's lower strings are brass.
    const brass = i === 2 ? clamp((54 - pitch) / 4) : is;
    for (let k = 0; k < 3; k++) metal[k] += w * (set.plain[k] + (set.low[k] - set.plain[k]) * brass);
  });
  return { thick, wound, metal };
}

/** How many sympathetic strings a sitar shows under its wires. */
const SYMPATHETIC = 9;

/** Spins the orb on the Ghost's switch small, changes it while it is smallest, and bursts it back. */
function morph(button: HTMLElement, change: () => void) {
  const me = button.querySelector('.orb');
  if (!me || matchMedia('(prefers-reduced-motion: reduce)').matches) return change();
  me.classList.remove('morph');
  void (me as HTMLElement).getBoundingClientRect();
  me.classList.add('morph');
  setTimeout(change, 200);
  setTimeout(() => me.classList.remove('morph'), 520);
}

/** What each instrument is called, on its button. */
const NAMES = ['Electric', 'Acoustic', 'Raga'];
/** How near counts as on it, in pixels. Fingers need more. */
const NEAR = { mouse: { magnet: 22, post: 18, wire: 12 }, touch: { magnet: 32, post: 28, wire: 22 } };
/** Pixels a press may wander and still be a tap. */
const TAP = 9;
/** Seconds held still on a wire before it lifts, to be moved. */
const LIFT = 0.45;
/** Seconds a hand holds still on open ground before the ring that says a wire is coming begins to fill, and until it lays one. */
const LAY_WAIT = 0.15;
const LAY = 0.8;
/** How far a magnet can be pulled from its wire before it comes off, in stage units. */
const AWAY = narrow ? 46 : 64;
/** Pixels at the bottom of the stage that belong to buttons. */
const BELOW = narrow ? 120 : 40;
const clamp = (x: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
const colour = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
const TINTS = TRAIL_COLOURS.map(colour);
const PACES = ['Holds', 'Every beat', 'Eighths', 'Sixteenths'];
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
/** How much a wire shows each way of striking it: a palm or a hand on it keeps it from swinging far. */
const KICK = [1, 0.3, 0.22, 0.85];
/** What the picture keeps of a kept strum: when it was made, the pass it last showed striking, and something of its own. */
type Shown = { born: number; struck: number; seed: number; near: number };

/** Steel wires you draw between posts. A wire's length is its note, a magnet on it makes it sing, and an amp makes it roar. */
export function wire(shell: Shell): Program {
  const { synth, tempo, clock } = shell;
  const settings = load(STORE, DEFAULTS);
  const scene = new Scene(canvas);
  const strums = new Strums();
  const magnets = new Magnets(tempo, () => strums.list);
  const shown = new Map<Strum, Shown>();
  /** Everything that has a part of its own in the Sound panel. */
  const parts = () => [...magnets.list, ...strums.list];
  /** How the hand strikes now, and new strums will. */
  const kindNow = () => Math.max(0, KINDS.indexOf(settings.strum));
  const playing = () => Math.max(0, INSTRUMENTS.indexOf(settings.instrument));
  /** How much the stage looks like each instrument's, as it changes from one to the next. */
  const look: [number, number, number] = [0, 0, 0];
  look[playing()] = 1;
  scene.look(look);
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
    if (!l) looks.set(w, (l = { kick: 0, since: 9, give: { ax: 0, ay: 0, bx: 0, by: 0 }, gave: -9, soft: 1 }));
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
    send({ type: 'params', values: { drive, tone, feedback, space, volume, bend: wheel + 12 * Math.log2(a4 / 440), instrument: playing() } });
    tempo.set(bpm, synth.time);
  };
  /** Tells the engine a wire's note, and where it lies. */
  const say = (w: Wire) => send({ type: 'tune', string: w.slot, pitch: w.pitch, x: clamp((w.ax + w.bx) / 2 / STAGE.width) });
  function pluck(w: Wire, at: number, force: number, kind = 0) {
    kick(w, force, kind);
    if (!early()) send({ type: 'pluck', id: ++ids, string: w.slot, time: 0, force, at, kind });
    return ids;
  }
  /** Shows it struck. */
  function kick(w: Wire, force: number, kind: number) {
    const look = lookOf(w);
    look.kick = Math.max(look.kick * Math.exp(-look.since * 2), force * KICK[kind]);
    look.since = 0;
    look.soft = KICK[kind];
  }
  /** Tells the engine what a magnet does now. Pulses already sent stay: they sing whatever it holds when they come. */
  function sing(m: Magnet) {
    send({ type: 'magnet', string: m.wire.slot, harmonic: m.n, id: ++ids, source: m.slot + 2, pulsed: PULSES[m.pulse] > 0 });
  }
  /** Forgets the pulses it was sent at its old pace. */
  const retime = (m: Magnet) => send({ type: 'cancel', string: m.wire.slot });

  const timeline = new Timeline(tempo, (pitch) => tuning.describe(pitch).name);
  const scope = new Scope<Magnet | Strum>(synth, timeline, {
    layers: ['Wires', 'Magnets', 'Amp', 'Room'],
    values: (s) => [
      s.ringing ? `${s.ringing} ringing` : 'silent', s.singing ? `${s.singing} singing` : 'none',
      playing() === 1 ? 'wooden box' : playing() === 2 ? 'gourd' : s.heat < 0.15 ? 'clean' : s.heat < 0.4 ? 'warm' : s.heat < 0.7 ? 'driven' : 'saturated', `${s.reverb.toFixed(1)} s`,
    ],
    other: 'Ghost', kept: 'Part',
    wave: '#b8bec6', whole: '#e9d2b0', panel: '#0d0f12', grid: '#1d2127', bars: '#3a3f47', faint: '#8d949e', text: '#eceef1',
  });

  // ---- The ghost ----

  /**
   * A guitarist nobody sees, playing over every wire: two bars at a time, from notes left to ring, through arpeggios and
   * tremolo, to hard strums, as it rises and falls like wind. Its own part, 1. It is not one of the eight, and cannot be pressed.
   */
  const layRing = document.getElementById('lay-ring')!;
  type Haunt = { wire: Wire; beat: number; force: number; kind: number; t: number; kicked?: true };
  /** What it has sent, to be shown as it is heard. */
  let haunted: Haunt[] = [];
  let queue: Haunt[] = [];
  /** Where its next two bars begin, and how much it plays, 0..1, as the bars before ended. */
  let phraseAt = -1;
  let gust = 0.6;
  let tex = 1;
  /** What it leaves to chance, from a number that a film can go on from, so that it plays the same there. */
  let luck = Math.floor(Math.random() * 2 ** 32);
  const chance = () => {
    luck = (luck + 0x6d2b79f5) >>> 0;
    let r = Math.imul(luck ^ (luck >>> 15), luck | 1);
    r ^= r + Math.imul(r ^ (r >>> 7), r | 61);
    return ((r ^ (r >>> 14)) >>> 0) / 2 ** 32;
  };
  let grooveAt = Math.floor(chance() * GROOVES.length);
  /** The orb on its switch changes to the player it is now, as it begins playing that way. */
  function become(who: string) {
    const button = document.getElementById('ghost')!;
    if (button.dataset.who === who) return;
    if (!button.dataset.who || !settings.ghostOn) {
      button.dataset.who = who;
      return;
    }
    morph(button, () => (button.dataset.who = who));
  }
  function compose(start: number) {
    const order = [...wires].sort((a, b) => a.pitch - b.pitch);
    const from = gust;
    // Each instrument's ghost is its own player. A rock guitarist stays near full tilt; a singer stays gentle; a sitar
    // player builds as a raga does, from a slow alap over some twelve bars to a racing jhala, and begins again.
    const who = playing();
    become(INSTRUMENTS[who]);
    const wind = Math.sin((start / 32) * 2 * Math.PI + 1);
    const raga = (start % 96) / 96;
    gust = clamp(who === 2 ? raga ** 1.2 + 0.08 * (chance() - 0.5) : who === 1 ? 0.42 + 0.2 * wind + 0.15 * (chance() - 0.5) : 0.72 + 0.32 * wind + 0.2 * (chance() - 0.5));
    // A good player stays with what it is doing a while, and changes when the wind does.
    const want = texture(Math.max(from, gust), who, chance);
    if (want !== tex && (chance() < 0.7 || Math.abs(want - tex) > 1)) tex = want;
    if (chance() < 0.25) grooveAt = Math.floor(chance() * GROOVES.length);
    // Where along the wires its hand is, for these bars.
    const t = 0.2 + 0.15 * chance();
    return phrase(order.length, tex, from, gust, chance, GROOVES[grooveAt]).map((n) => ({ wire: order[n.i], beat: start + n.b, force: n.force, kind: n.kind, t: t + 0.04 * (chance() - 0.5) }));
  }
  function comp(until: number) {
    if (!settings.ghostOn || !wires.length) {
      queue = [];
      phraseAt = -1;
      return;
    }
    // After a while away it comes in on the next bar, and does not catch up.
    if (until > phraseAt + 4 || queue[0]?.beat < until - 4) {
      queue = [];
      phraseAt = -1;
    }
    if (phraseAt < 0) phraseAt = Math.ceil(beatNow() / 4) * 4;
    while (until >= phraseAt) {
      queue.push(...compose(phraseAt));
      phraseAt += 8;
    }
    while (queue.length && queue[0].beat <= until) {
      const n = queue.shift()!;
      if (!gains[1] || !wires.includes(n.wire)) continue;
      send({ type: 'pluck', id: ++ids, string: n.wire.slot, time: tempo.timeAt(n.beat), force: Math.max(0.12, n.force), at: n.t, source: 1, kind: n.kind });
      haunted.push(n);
    }
  }

  // ---- Time ----

  const opened = clock();
  const beatNow = () => tempo.beatAt(synth.running ? synth.time : clock() - opened);
  /** Strokes of kept strums sent ahead, for the picture to show as they are heard. */
  let coming: { s: Strum; wire: Wire; beat: number; force: number }[] = [];
  /** Pulses sent ahead, for the picture: when each magnet last began to pull. */
  const pulled = new Map<Magnet, number>();
  let pulses: { m: Magnet; beat: number }[] = [];
  function run(until: number) {
    magnets.due(until, (m, beat, seconds) => {
      send({ type: 'pulse', string: m.wire.slot, time: tempo.timeAt(beat), length: seconds });
      pulses.push({ m, beat });
    });
    comp(tempo.beatAt(until));
    // Each kept strum strikes the wires its hand's moves cross now, when and as hard as the hand did.
    strums.due(tempo.beatAt(until), wires, (s, wire, t, beat, speed) => {
      if (!gains[s.slot + 2]) return;
      const strength = force((speed * tempo.bpm) / 60);
      send({ type: 'pluck', id: ++ids, string: wire.slot, time: tempo.timeAt(beat), force: strength, at: t, source: s.slot + 2, kind: s.kind });
      coming.push({ s, wire, beat, force: strength });
    });
  }

  // ---- What is kept ----

  /** Who gets through: those soloed if there are any, otherwise those not muted. You always do. */
  const gains = Array<number>(SOURCES).fill(1);
  const ghostTrack = { mute: false, solo: false };
  const signs = new Map<Magnet, HTMLButtonElement>();
  /** Each kept strum's number and ×, at the end it goes to, and the mark of how it strikes, at the end it starts from. */
  const strumSigns = new Map<Strum, { sign: HTMLButtonElement; mark: HTMLButtonElement }>();
  let pointed: Magnet | Strum | undefined;
  function show() {
    // Nothing shows that a ghost that is off is soloed, and it would silence the rest.
    if (!settings.ghostOn) ghostTrack.mute = ghostTrack.solo = false;
    const all = parts();
    const soloing = ghostTrack.solo || all.some((m) => m.solo);
    gains[1] = +(soloing ? ghostTrack.solo : !ghostTrack.mute);
    for (const m of all) {
      const gain = +(soloing ? m.solo : !m.mute);
      gains[m.slot + 2] = gain;
      send({ type: 'level', source: m.slot + 2, level: gain });
    }
    const { list } = magnets;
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
    for (const [s, { sign, mark }] of strumSigns)
      if (!strums.list.includes(s)) {
        sign.remove();
        mark.remove();
        strumSigns.delete(s);
        if (pointed === s) pointed = undefined;
      }
    for (const s of strums.list) {
      let its = strumSigns.get(s);
      if (!its) {
        const sign = Object.assign(document.createElement('button'), { type: 'button', title: `Take strum ${s.slot + 1} away`, ariaLabel: `Take strum ${s.slot + 1} away` });
        sign.append(String(s.slot + 1), Object.assign(document.createElement('span'), { textContent: '×' }));
        sign.style.setProperty('--trail', TRAIL_COLOURS[s.slot]);
        sign.onclick = () => drop(s);
        const mark = Object.assign(document.createElement('button'), { type: 'button', className: 'mark' });
        mark.onclick = () => {
          s.kind = (s.kind + 1) % KINDS.length;
          told = { text: `${cap(KINDS[s.kind])} strum`, till: clock() + 1.4 };
          show();
        };
        for (const b of [sign, mark]) {
          b.onpointerenter = () => (pointed = s);
          b.onpointerleave = () => (pointed = undefined);
        }
        strumSigns.set(s, (its = { sign, mark }));
        signsEl.append(sign, mark);
      }
      const [is, next] = [KINDS[s.kind], KINDS[(s.kind + 1) % KINDS.length]];
      if (its.mark.dataset.kind !== is) {
        its.mark.dataset.kind = is;
        its.mark.title = its.mark.ariaLabel = `Strum ${s.slot + 1} is ${is}: make it ${next}`;
      }
    }
    scope.show(all, settings.ghostOn ? ghostTrack : null, gains, (k) => `${'wire' in k ? 'Magnet' : cap(KINDS[k.kind])} ${k.slot + 1}`);
  }
  scope.onMix = (what, k) => {
    const track = k ?? ghostTrack;
    const on = !track[what];
    track.mute = track.solo = false;
    track[what] = on;
    show();
  };
  scope.onPoint = (k) => (pointed = k);
  /** Makes room for one more part: when all eight are taken, the oldest of the same sort goes, or failing that, of the other. */
  function room(mine: 'magnet' | 'strum') {
    if (parts().length < SOURCES - 2) return;
    if (mine === 'strum') {
      if (strums.list.length) drop(strums.list[0]);
      else lift(magnets.list[0]);
    } else if (!magnets.list.length) drop(strums.list[0]);
    // Otherwise the oldest magnet makes way as the new one is put on.
  }
  /** The first part no one has. */
  const freeSlot = () => {
    let slot = 0;
    while (parts().some((k) => k.slot === slot)) slot++;
    return slot;
  };
  /** Keeps a strum going by itself: its hand's moves, over and over, every `beats` from `start`, sent from `done` on. */
  function hold(line: Ends, moves: Move[], start: number, beats: number, kind: number, done: number, born = clock(), slot?: number) {
    room('strum');
    const s = strums.add(line, moves, start, beats, kind, slot === undefined || parts().some((k) => k.slot === slot) ? freeSlot() : slot, done);
    shown.set(s, { born, struck: -Infinity, seed: Math.random(), near: -9 });
    show();
    return s;
  }
  function drop(s: Strum) {
    strums.remove(s);
    shown.delete(s);
    for (const [id, h] of hands) if (h.has === 'line' && h.strum === s) hands.delete(id);
    show();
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
    room('magnet');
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
  type Under = { magnet: Magnet } | { wire: Wire; end: 'a' | 'b' } | { wire: Wire; t: number } | { strum: Strum } | undefined;
  /** What is under a point. How near that is, is how near it looks. */
  function under(e: MouseEvent & { pointerType?: string }): Under {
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
    for (const s of strums.list) {
      const { far } = nearest(s, x, y);
      if (far < least) [best, least] = [{ strum: s }, far];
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
      ? h.has === 'ground' ? (h.across ? 'draw' : !h.moved && clock() - h.trail[0].t > LAY_WAIT ? 'filling' : 'strum') : h.has === 'strum' ? 'strum' : h.has === 'line' ? 'line' : h.has === 'wire' && !h.lifted ? 'push' : 'hold'
      : !over ? 'strum' : 'magnet' in over ? 'magnet' : 'strum' in over ? 'line' : 'end' in over ? 'end' : 'wire';
  };
  const beatOf = (t: number) => beatNow() - ((clock() - t) * tempo.bpm) / 60;
  /** The strum a hand would keep, if let go of now: back and forth made tight, or any sweep as it went. A finger, which has to press to play at all, only keeps the first. */
  const forming = (h: Hand) => {
    if (h.has !== 'strum' || !settings.loopsOn) return undefined;
    return keepable(h.trail, wires, 60 / tempo.bpm, clock()) ?? (h.finger ? undefined : swept(h.trail, wires, beatOf, clock()));
  };
  /** Where the mouse last was over the stage, not pressed. */
  let hovered: Dot | undefined;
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
      pluck(w, t, force(speed), kindNow());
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
    const base = { from: p, down: { x: e.clientX, y: e.clientY }, last: p, at: clock(), ...p, moved: false, finger: e.pointerType === 'touch', trail: [{ ...p, t: clock() }] };
    if (!at) hands.set(e.pointerId, { ...base, has: 'ground', across: e.shiftKey });
    else if ('magnet' in at) hands.set(e.pointerId, { ...base, has: 'magnet', magnet: at.magnet, away: false });
    else if ('strum' in at) hands.set(e.pointerId, { ...base, has: 'line', strum: at.strum });
    else {
      const was = { ax: at.wire.ax, ay: at.wire.ay, bx: at.wire.bx, by: at.wire.by };
      if ('end' in at) hands.set(e.pointerId, { ...base, has: 'post', wire: at.wire, end: at.end, was });
      else hands.set(e.pointerId, { ...base, has: 'wire', wire: at.wire, t: at.t, aside: 0, lifted: false, was });
      choose(at.wire);
    }
    over = hovered = undefined;
    showCursor();
    shell.touched();
  };
  canvas.onpointermove = (e) => {
    const p = inside(even.at(e));
    let h = hands.get(e.pointerId);
    if (!h) {
      if (e.pointerType === 'touch') return;
      const t = clock();
      // Its first move after a rest is as quick as any other.
      if (settings.hoverOn && !e.shiftKey && hovered) strum(hovered, p, Math.min(t - hovered.t, 0.05));
      hovered = { ...p, t };
      over = under(e);
      if (over && 'wire' in over) choose(over.wire);
      return showCursor();
    }
    const now = clock();
    const seconds = now - h.at;
    const last = h.last;
    Object.assign(h, { x: p.x, y: p.y, last: p, at: now });
    h.moved ||= Math.hypot(e.clientX - h.down.x, e.clientY - h.down.y) > TAP;
    h.trail.push({ ...p, t: now });
    // As much as a loop can hold.
    while (h.trail[0].t < now - (MOST_BEATS * 60) / tempo.bpm) h.trail.shift();
    // A press on a kept strum that moves off is a hand like any other: it strums, or draws.
    if (h.has === 'line') {
      if (!h.moved) return;
      hands.set(e.pointerId, (h = { ...h, has: 'ground', across: false }));
    }
    // A hand cannot pass through a wire without playing it, unless it is laying one.
    if (h.has === 'strum' || (h.has === 'ground' && !h.across)) {
      if (strum(last, p, seconds) && h.has === 'ground') hands.set(e.pointerId, (h = { ...h, has: 'strum' }));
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
        if (up && h.across && h.moved && lengthOf(ends) >= LEAST) choose(add(ends));
        break;
      }
      case 'strum': {
        // Let go of, it keeps going, as hard as it was played; back and forth, tight on the beat.
        const kept = up && forming(h);
        if (!kept) break;
        const { start, beats, moves } = 'passes' in kept ? tightened(kept.passes, wires, beatOf) : kept;
        const s = hold(kept, moves, start, beats, kindNow(), beatNow());
        told = { text: `${cap(KINDS[s.kind])} strum kept, ${beats} beat${beats > 1 ? 's' : ''} round`, till: clock() + 1.8 };
        break;
      }
      case 'line': {
        if (!up || h.moved) break;
        const s = h.strum;
        s.mute = !s.mute;
        if (!s.mute) s.solo = false;
        show();
        told = { text: s.mute ? 'Silenced' : 'Back on the next step', till: clock() + 1.4 };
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
    // What is under it now, so that what it says and how it looks is right before it moves again.
    if (e.pointerType !== 'touch') over = under(e);
    showCursor();
  };
  canvas.onpointerup = letGoOf;
  canvas.onpointercancel = letGoOf;
  canvas.onpointerleave = () => {
    over = hovered = undefined;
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

  const hoverButton = document.getElementById('wire-hover')!;
  const loopsButton = document.getElementById('wire-loops')!;
  const ghostButton = document.getElementById('ghost')!;
  ghostButton.dataset.who = INSTRUMENTS[playing()];
  const kindButton = document.getElementById('strum-kind')!;
  const instrumentButton = document.getElementById('wire-instrument')!;
  instrumentButton.onclick = () => {
    settings.instrument = INSTRUMENTS[(playing() + 1) % INSTRUMENTS.length];
    // The ghost changes player on the next beat, not at the end of what it was playing.
    const next = Math.ceil(beatNow() + 0.25);
    queue = queue.filter((n) => n.beat < next);
    if (phraseAt >= 0) {
      // A short fill up to the next bar as the new player, so that what it plays after stays on the bar.
      const bar = Math.ceil(next / 4) * 4;
      if (bar > next && settings.ghostOn && wires.length) queue.push(...compose(next).filter((n) => n.beat < bar));
      phraseAt = bar;
    }
    save(STORE, settings);
    pushSound();
    syncButtons();
    told = { text: NAMES[playing()], till: clock() + 1.4 };
  };
  const syncButtons = () => {
    ghostButton.setAttribute('aria-pressed', String(settings.ghostOn));
    hoverButton.setAttribute('aria-pressed', String(settings.hoverOn));
    loopsButton.setAttribute('aria-pressed', String(settings.loopsOn));
    kindButton.firstChild!.textContent = cap(KINDS[kindNow()]);
    instrumentButton.textContent = NAMES[playing()];
    instrumentButton.dataset.instrument = INSTRUMENTS[playing()];
    // Only the electric has an amp: its drive and feedback, and the amp among the layers of its sound, are not the others'.
    document.getElementById('panel')!.toggleAttribute('data-unplugged', playing() > 0);
    scope.name(2, playing() ? 'Body' : 'Amp');
    kindButton.dataset.kind = KINDS[kindNow()];
    shell.renamed();
  };
  kindButton.onclick = () => {
    settings.strum = KINDS[(kindNow() + 1) % KINDS.length];
    save(STORE, settings);
    syncButtons();
  };
  for (const [button, key] of [[ghostButton, 'ghostOn'], [hoverButton, 'hoverOn'], [loopsButton, 'loopsOn']] as const)
    button.onclick = () => {
      if (button === ghostButton) morph(ghostButton, () => {});
      settings[key] = !settings[key];
      save(STORE, settings);
      syncButtons();
      showCursor();
      show();
    };
  const empty = () => {
    for (const m of [...magnets.list]) lift(m);
    for (const s of [...strums.list]) drop(s);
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
    // Across two wires at the same way along each, running on a little past both.
    for (const [i, j, t, rate, kind] of START_STRUMS) {
      const at = (w: Wire) => ({ x: w.ax + (w.bx - w.ax) * t, y: w.ay + (w.by - w.ay) * t });
      const [p, q] = [at(wires[i]), at(wires[j])];
      const [dx, dy] = [(q.x - p.x) * 0.3, (q.y - p.y) * 0.3];
      const line = { ax: p.x - dx, ay: p.y - dy, bx: q.x + dx, by: q.y + dy };
      hold(line, strokesAlong(line, RATES[rate]), Math.ceil(beat), 4, kind, beat, -9);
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
    const swing = Math.min(24, 60 * Math.max(0, Math.max((ring - held * 1.4) * look.soft, kick)) ** 0.75 * long);
    return { swing: calm ? swing * 0.3 : swing, sing: Math.min(15, 80 * held ** 0.85 * long) * (calm ? 0.3 : 1), level: ring };
  }

  /** What the readout says: a note being played, or what a hand over something could do with it. */
  function words(now: number) {
    if (now < told.till) return told.text;
    const key = [...keys.values()].at(-1);
    if (key) return tuning.spell(key.pitch);
    for (const h of hands.values()) {
      if (h.has === 'strum') return forming(h) ? 'Let go, and it keeps strumming' : '';
      if (h.has === 'ground' && h.across && !h.moved) return 'Now drag to lay a wire';
      if (h.has === 'ground' && h.across && h.moved && lengthOf({ ax: h.from.x, ay: h.from.y, bx: h.x, by: h.y }) >= LEAST) return tuning.describe(snapped({ ax: h.from.x, ay: h.from.y, bx: h.x, by: h.y }).pitch).name;
      if (h.has === 'post' || h.has === 'wire') return tuning.describe(h.wire.pitch).name;
      if (h.has === 'magnet') return tuning.describe(h.magnet.wire.pitch + above(h.magnet.n)).name;
    }
    const strum = pointed && !('wire' in pointed) ? pointed : over && 'strum' in over ? over.strum : undefined;
    if (strum) {
      const is = `${cap(KINDS[strum.kind])} strum, ${strum.beats} beat${strum.beats > 1 ? 's' : ''} round.`;
      return pointed === strum
        ? `${is} Its round mark makes it ${KINDS[(strum.kind + 1) % KINDS.length]}, its × takes it away`
        : `${is} Click to ${strum.mute ? 'bring it back' : 'silence it'}`;
    }
    if (over && 'magnet' in over) {
      const m = over.magnet;
      return `${tuning.describe(m.wire.pitch + above(m.n)).name}, ${PACES[m.pulse].toLowerCase()}. Click to change its pulse, drag along for another harmonic`;
    }
    if (over && 'end' in over) return `${tuning.describe(over.wire.pitch).name}. Drag the post to tune it`;
    if (over && 'wire' in over) return `${tuning.describe(over.wire.pitch).name}. Click to put a magnet on it: it keeps the wire singing`;
    return wires.length ? '' : 'Press and hold still, then drag to lay a wire';
  }

  /** Where along a kept strum's line its hand is at a beat, 0 at a. */
  const shuttle = (s: Strum, beat: number) => {
    const p = strums.hand(s, beat);
    return clamp(along(s, p.x, p.y));
  };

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
      if (!which) magnets.list.forEach(sing);
      pushSound();
      show();
      syncButtons();
    },
    hint() {
      return {
        mouse: `${settings.hoverOn ? `Move across the wires to play${settings.loopsOn ? ', press and sweep to keep it going' : ''}` : `Press and sweep across the wires to play${settings.loopsOn ? ', and it keeps going' : ''}`}. To lay a wire, press and hold still a moment, then drag.`,
        touch: 'Sweep across the wires to play, back and forth to keep it going. To lay a wire, hold still a moment, then drag.',
      };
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
      strums.skip(beatNow());
      queue = queue.filter((n) => n.beat >= beatNow());
      if (phraseAt < beatNow()) phraseAt = -1;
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
      // Held still a moment on open ground, a hand lays a wire instead of strumming: a ring fills around it as it waits,
      // shown only once it is plainly holding, so that a quick strum never flashes it.
      let filling = -1;
      let ringAt: Point | undefined;
      for (const h of hands.values()) {
        if (h.has !== 'ground' || h.moved || h.across) continue;
        const held = now - h.trail[0].t;
        if (held > LAY) {
          h.across = true;
          showCursor();
          layRing.classList.add('done');
          continue;
        }
        filling = clamp((held - LAY_WAIT) / (LAY - LAY_WAIT));
        ringAt = h.from;
      }
      if (ringAt && filling > 0) {
        // The cursor's own ring becomes the one that fills.
        if (canvas.dataset.cursor !== 'filling') showCursor();
        const at = even.shown(ringAt.x, ringAt.y);
        layRing.style.translate = `${at.x.toFixed(1)}px ${at.y.toFixed(1)}px`;
        layRing.style.setProperty('--p', filling.toFixed(3));
        layRing.classList.remove('done');
        layRing.classList.add('on');
      } else layRing.classList.remove('on');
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
      const hidden: WireLook[] = [];
      let stirred = 0;
      /** How much the stage is each sound's, under a name a wire's own look does not hide. */
      const sounds = look;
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
        const string = stringOf(w.pitch, sounds);
        drawn.push({ ax, ay, bx, by, hand: h ? (h.has === 'wire' && h.lifted ? 2 : 1) : w === chosen ? 0.5 : 0, at: pushed?.t ?? 0.5, aside: pushed?.aside ?? 0, swing, n: s?.n ?? 1, sing: s ? held : 0, heat, ...string });
        stirred += swing;
        const end = h?.has === 'post' ? h.end : undefined;
        posts.push({ x: ax, y: ay, hand: end === 'a' ? 1 : 0 }, { x: bx, y: by, hand: end === 'b' ? 1 : 0 });
      }
      // The wire being drawn, at the length it will settle to.
      for (const h of hands.values())
        if (h.has === 'ground' && h.across) {
          const ends = { ax: h.from.x, ay: h.from.y, bx: h.x, by: h.y };
          // Its first post, as soon as the hand has held still long enough.
          if (!h.moved || lengthOf(ends) < LEAST) {
            posts.push({ x: ends.ax, y: ends.ay, hand: 1 });
            continue;
          }
          drawn.push({ ...ends, hand: 1, at: 0.5, aside: 0, swing: 0, n: 1, sing: 0, heat: 0, ...stringOf(h.has === 'ground' && lengthOf({ ax: h.from.x, ay: h.from.y, bx: h.x, by: h.y }) >= LEAST ? snapped({ ax: h.from.x, ay: h.from.y, bx: h.x, by: h.y }).pitch : 52, sounds) });
          posts.push({ x: ends.ax, y: ends.ay, hand: 0 }, { x: ends.bx, y: ends.by, hand: 1 });
          const { length } = snapped(ends);
          const k = length / lengthOf(ends);
          posts.push({ x: ends.ax + (ends.bx - ends.ax) * k, y: ends.ay + (ends.by - ends.ay) * k, hand: 0.4 });
        }

      const seen = (m: Magnet) => (gains[m.slot + 2] ? 1 : 0.25) * (pointed && pointed !== m ? 0.5 : 1);
      // Kept strokes show on the wires as they are heard.
      for (const c of coming) if (c.beat <= beat) {
        kick(c.wire, c.force, c.s.kind);
        const its = shown.get(c.s);
        if (its) its.struck = Math.max(its.struck, c.beat);
      }
      coming = coming.filter((c) => c.beat > beat && strums.list.includes(c.s));
      // The ghost's: a pale touch across each wire where and as it strikes it, gone in half a second.
      const ago = (h: Haunt) => ((beat - h.beat) * 60) / tempo.bpm;
      haunted = haunted.filter((h) => ago(h) < 0.5 && wires.includes(h.wire));
      const pale: StrumLook[] = haunted.filter((h) => h.beat <= beat).slice(-14).map((h) => {
        if (!h.kicked) {
          kick(h.wire, h.force, h.kind);
          h.kicked = true;
        }
        const w = h.wire;
        const [dx, dy] = [w.bx - w.ax, w.by - w.ay];
        const len = Math.hypot(dx, dy) || 1;
        const half = 10 + 22 * h.force;
        const [nx, ny] = [(-dy / len) * half, (dx / len) * half];
        const [x, y] = [w.ax + dx * h.t, w.ay + dy * h.t];
        const age = ago(h);
        return { ax: x - nx, ay: y - ny, bx: x + nx, by: y + ny, kind: h.kind, there: 0.55 * (1 - age / 0.5), hand: 0, grown: 1, u: -9, tail: -9, flash: 0.8 * Math.exp(-age * 10), seed: (w.slot * 0.37) % 1 };
      });
      const strummed: StrumLook[] = strums.list.map((s) => {
        const its = shown.get(s) ?? { born: -9, struck: -Infinity, seed: 0.5, near: -9 };
        const heard = gains[s.slot + 2] > 0;
        const since = ((beat - its.struck) * 60) / tempo.bpm;
        const h = [...hands.values()].some((h) => h.has === 'line' && h.strum === s);
        const near = h || pointed === s || (over && 'strum' in over && over.strum === s);
        return {
          ax: s.ax, ay: s.ay, bx: s.bx, by: s.by, kind: s.kind, there: (heard ? 1 : 0.3) * (pointed && pointed !== s ? 0.55 : 1), hand: near ? 1 : 0,
          grown: clamp((now - its.born) / 0.45), u: shuttle(s, beat), tail: shuttle(s, beat - (0.04 * tempo.bpm) / 60), flash: heard ? Math.exp(-since * 9) : 0, seed: its.seed,
        };
      });
      // What a strumming hand would keep, if let go of now: none once it has held still too long.
      for (const h of hands.values()) {
        const line = forming(h);
        if (line) strummed.push({ ...line, kind: kindNow(), there: 0.5, hand: 0, grown: 1, u: -9, tail: -9, flash: 0, seed: 0.3 });
      }
      const looked: MagnetLook[] = magnets.list.map((m) => {
        const h = [...hands.values()].find((h) => h.has === 'magnet' && h.magnet === m);
        const at = h?.has === 'magnet' && h.away ? { x: h.x, y: h.y } : placeOf(m);
        const w = m.wire;
        const since = pulled.has(m) ? ((beat - pulled.get(m)!) * 60) / tempo.bpm : 9;
        const pull = PULSES[m.pulse] ? Math.exp(-since * 6) : clamp((heard?.[2 + w.slot * 2] ?? 0) * 14);
        return { ...at, turn: Math.atan2(w.by - w.ay, w.bx - w.ax), colour: TINTS[m.slot], there: seen(m), pull, hand: h ? 1 : 0 };
      });
      // Changing instrument, the stage turns from one to the other.
      if (look[playing()] < 1) {
        const k = Math.min(1, dt / 0.6);
        look.forEach((w, i) => (look[i] = i === playing() ? Math.min(1, w + k) : Math.max(0, w - k)));
        scene.look(look);
      }
      // A sitar's sympathetic strings: a fan of hair-thin ones of their own, under the whole stage, from pegs past its left edge to
      // a low bridge past its right. Nobody plays them; they stir as the wires above ring.
      if (sounds[2] > 0.01) {
        const { width: W, height: H } = STAGE;
        for (let i = 0; i < SYMPATHETIC; i++) {
          const k = i / (SYMPATHETIC - 1);
          const stir = Math.min(4, 0.12 * stirred) * (0.6 + 0.4 * Math.sin(now * 1.7 + i * 2.1));
          hidden.push({ ax: -40, ay: H * (0.2 + 0.56 * k), bx: W + 40, by: H * (0.1 + 0.8 * k), hand: 0, at: 0.5, aside: 0, swing: stir, n: 1, sing: 0, heat: 0, thick: 0.2 * sounds[2], metal: [0.42, 0.35, 0.25], wound: 0 });
        }
      }
      scene.draw(dt, now, hot, lights, [...hidden, ...drawn], posts, looked, [...strummed, ...pale]);

      const { scale } = even.frame();
      for (const [m, sign] of signs) {
        const { x, y } = even.shown(placeOf(m).x, placeOf(m).y);
        // Clear of the magnet and of its wire, which are to be pressed as well: off the wire's upper side if there is room, otherwise its lower.
        const w = m.wire;
        const long = Math.hypot(w.bx - w.ax, w.by - w.ay) || 1;
        let [nx, ny] = [(w.by - w.ay) / long, (w.ax - w.bx) / long];
        if (ny > 0) [nx, ny] = [-nx, -ny];
        const far = MAGNET * scale + 2 + 26 * Math.abs(nx) + 14 * Math.abs(ny);
        const room = y + ny * far > 60;
        if (!room) [nx, ny] = [-nx, -ny];
        sign.style.translate = `${(x + nx * far).toFixed(1)}px ${(y + ny * far - 28).toFixed(1)}px`;
        sign.classList.toggle('under', !room);
        sign.classList.toggle('off', !gains[m.slot + 2]);
      }
      // A strum's number and × just before the end it starts from, and its mark just past the end it goes to.
      for (const [s, { sign, mark }] of strumSigns) {
        const a = even.shown(s.ax, s.ay);
        const b = even.shown(s.bx, s.by);
        const long = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const [dx, dy] = [(b.x - a.x) / long, (b.y - a.y) / long];
        const put = (el: HTMLElement, x: number, y: number) => (el.style.translate = `${clamp(x, 24, view.width - 24).toFixed(1)}px ${(clamp(y, 70, view.height - BELOW * scale - 24) - 28).toFixed(1)}px`);
        put(sign, a.x - dx * 34, a.y - dy * 34);
        put(mark, b.x + dx * 22, b.y + dy * 22);
        const heard = gains[s.slot + 2] > 0;
        sign.classList.toggle('off', !heard);
        mark.classList.toggle('off', !heard);
        // Shown only as they are wanted, so that the slate stays clear: when a hand is near it, or the panel is open.
        const its = shown.get(s);
        if (its && (pointed === s || (over && 'strum' in over && over.strum === s))) its.near = now;
        const wanted = its && now - Math.max(its.near, its.born) < 2;
        sign.classList.toggle('quiet', !wanted);
        mark.classList.toggle('quiet', !wanted);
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
      const text = words(now);
      // What a hand could do is said smaller than a note.
      readoutEl.classList.toggle('coach', text.length > 22);
      return text;
    },
    letGo() {
      for (const h of hands.values()) if (h.has === 'wire') send({ type: 'push', string: h.wire.slot, semitones: 0 });
      hands.clear();
      over = hovered = undefined;
      showCursor();
    },
    stop() {
      this.keys.silence();
      this.letGo();
      empty();
      document.getElementById('panel')!.removeAttribute('data-unplugged');
      pulses = [];
      settings.ghostOn = false;
      queue = [];
      phraseAt = -1;
      syncButtons();
      show();
      send({ type: 'panic' });
    },
    keep: (film) => ({
      ...(film && { ghost: { track: { ...ghostTrack }, luck, gust, tex, grooveAt, phraseAt, queue: queue.map((n) => ({ ...n, wire: wires.indexOf(n.wire) })) } }),
      // What it sounds like and how a hand strikes are not set in the panel, so they come along here.
      instrument: settings.instrument,
      strum: settings.strum,
      wires: wires.map(({ ax, ay, bx, by }) => ({ ax: short(ax, 2), ay: short(ay, 2), bx: short(bx, 2), by: short(by, 2) })),
      magnets: magnets.list.map(({ slot, mute, solo, wire, at, pulse, start, beats }) => ({ slot, mute, solo, wire: wires.indexOf(wire), at, pulse, start: phase(start, beats) })),
      // Where in two passes it begins, so that it goes the same way: from a on the beat it is kept at.
      strums: strums.list.map(({ slot, mute, solo, ax, ay, bx, by, kind, moves, start, beats }) => ({
        slot, mute, solo, ax: short(ax, 2), ay: short(ay, 2), bx: short(bx, 2), by: short(by, 2), kind: KINDS[kind], beats, start: phase(start, beats),
        moves: moves.flatMap((m) => [short(m.x, 1), short(m.y, 1), short(m.b, 3)]),
      })),
    }),
    open(kept) {
      const { wires: saved, magnets: held, strums: going, instrument, strum, ghost } = obj(kept);
      this.letGo();
      settings.instrument = INSTRUMENTS.find((i) => i === instrument) ?? DEFAULTS.instrument;
      settings.strum = KINDS.find((k) => k === strum) ?? DEFAULTS.strum;
      ghostButton.dataset.who = settings.instrument;
      save(STORE, settings);
      pushSound();
      syncButtons();
      empty();
      for (const w of [...wires]) remove(w);
      const [W, H] = [STAGE.width, STAGE.height];
      for (const w of list(saved, WIRES)) {
        const ends = { ax: num(w.ax, -W, 2 * W), ay: num(w.ay, -H, 2 * H), bx: num(w.bx, -W, 2 * W), by: num(w.by, -H, 2 * H) };
        if (lengthOf(ends) >= LEAST * 0.7) looks.delete(add(ends));
      }
      if (ghost) {
        const g = obj(ghost);
        Object.assign(ghostTrack, mixed(g.track));
        luck = whole(g.luck, 0, 2 ** 32 - 1);
        gust = num(g.gust, 0, 1);
        tex = whole(g.tex, 0, 9);
        grooveAt = whole(g.grooveAt, 0, GROOVES.length - 1);
        phraseAt = num(g.phraseAt, -1, 1e9);
        queue = list(g.queue, 2000).flatMap((n) => {
          const wire = wires[whole(n.wire, -1, WIRES)];
          return wire ? [{ wire, beat: num(n.beat, 0, 1e9), force: num(n.force, 0, 2), kind: whole(n.kind, 0, 3), t: num(n.t, 0, 1) }] : [];
        });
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
      for (const { slot, mute, solo, ...k } of slotted(going)) {
        const ends = { ax: num(k.ax, -W, 2 * W), ay: num(k.ay, -H, 2 * H), bx: num(k.bx, -W, 2 * W), by: num(k.by, -H, 2 * H) };
        if (lengthOf(ends) < 1 || parts().length >= SOURCES - 2) continue;
        // The hand's own moves, or, kept before strums went as they were played, strokes at the pace it had.
        const flat: unknown[] = Array.isArray(k.moves) ? k.moves.slice(0, 3 * 2000) : [];
        let beats = whole(k.beats, 1, MOST_BEATS, 4);
        let moves: Move[] = [];
        for (let i = 0; i + 2 < flat.length; i += 3) moves.push({ x: num(flat[i], -W, 2 * W), y: num(flat[i + 1], -H, 2 * H), b: num(flat[i + 2], 0, beats) });
        if (!moves.length) {
          beats = 4;
          moves = strokesAlong(ends, RATES[whole(k.rate, 0, RATES.length - 1, 1)]);
        }
        const s = hold(ends, moves, 0, beats, Math.max(0, KINDS.indexOf(k.kind as never)), 0, -9, slot);
        Object.assign(s, { mute, solo, start: num(k.start, 0, 2 * s.beats) });
      }
      magnets.skip(beatNow());
      strums.skip(beatNow());
      magnets.list.forEach(sing);
      syncButtons();
      show();
    },
  };
}
