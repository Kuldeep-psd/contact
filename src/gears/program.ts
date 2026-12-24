import { list, num, obj, whole as count } from '../arrangement';
import { film } from '../asked';
import { calm, narrow } from '../device';
import type { Program, Shell } from '../program';
import { Scope, TRAIL_COLOURS } from '../scope';
import { load, save } from '../settings';
import { even, played, STAGE, view } from '../stage';
import { SOURCES } from '../synth/instrument';
import { Timeline, type Kept } from '../timeline';
import { Tuning } from '../tuning';
import { axle, closed, compact, fineOf, layout, linksAt, nearest, onward, PITCH, placeIn, places, type Cell, type Cluster, type Link, type Place } from './cluster';
import { KINDS, KITS, SOUNDS, type GearsEvent, type Kind, type Kit } from './events';
import { boss, HALF, LEAN, lifted, partAt, shorter, ticker, turned, type Spot } from './float';
import { force } from './kits';
import { EXTRAS } from './extras';
import { chord, columns, feeling, first, HATS, offered, PERC, rung, sounds, steps, title, VOICED } from './notes';
import { pans } from './pan';
import { Scene, type ChipLook, type GearLook } from './scene';
import { DEFAULTS, GROUPS, STORE } from './settings';
import { snapped, START } from './start';
import { angleOf, aside, BAR, MOST, place, SIZES, slotAt, teethOf, Train, weight, whole, type Gear } from './train';

const canvas = document.querySelector<HTMLCanvasElement>('#gears canvas')!;
const signsEl = document.getElementById('wheels')!;
const chooserEl = document.getElementById('gear-chooser')!;
const motor = document.getElementById('motor')!;
const kitButton = document.getElementById('gears-kit')!;

/** What a hand has hold of. `down` is where it came down in the window. */
type Hand = { down: { x: number; y: number }; moved: boolean } & (
  | { has: 'nothing' }
  | { has: 'teeth'; there: boolean; last: string }
  | { has: 'edge'; gear: Gear; from: number; size: number; pin: { x: number; y: number }; hold: { k: number; x: number; y: number } }
);
type Under = { gear: Gear } & ({ part: 'tooth'; k: number } | { part: 'edge' } | { part: 'body' });

/** The size things are drawn at: the wide stage's, or the phone's. The cluster may draw them smaller or larger, to fit. */
const U = narrow ? 0.36 : 1;
/** A gear's radius to the tips of its teeth, by its place in SIZES, before U. */
const RADII = [96, 108, 120, 136, 152, 172, 192];
/** As in the shaders, before U: how deep a tooth is. */
const DEPTH = 32;
/** The outline of the next gear: the smallest there is, and how far from its middle a hand still asks for it. */
const NEXT = RADII[0];
const REACH = 300;
/** How many fine teeth a gear of each size has round its rim, which mesh with the links. */
const FINE = RADII.map(fineOf);
/** How far a hand pulls a gear's edge for each size, the same for every step. */
const STEP = 34;
/** Where the cluster may stand: clear of the name, the readout and the buttons at the top, and the tabs at the bottom. */
const AREA = narrow ? { x: 6, y: 66, w: 378, h: 600 } : { x: 56, y: 112, w: 1808, h: 830 };
/** How far down the window the words at the top reach, in pixels, which do not shrink with the stage above an open panel. */
const HEAD = 114;
/** How near counts as on an edge, in pixels. Fingers need more. */
const NEAR = { mouse: 16, touch: 22 };
/** Things learned, so that the readout stops teaching them. */
const LEARN = { stop: 1, snap: 2, size: 4, add: 8 };
/** Seconds ahead in which what was sent is left alone when a gear changes. */
const SOON = 0.05;
/** Seconds a stopped gear takes to coast on round to its first tooth: a little, and more for each turn it has to go. */
const PARK = [0.12, 0.5];
/** Seconds a gear started again takes to spin on to where the drive has got to. */
const CATCH = 0.18;
/** Seconds a stopped gear takes to lift off its axle, and to come back down onto it. */
const RISE = 0.35;
const LAND = 0.25;
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const inset = (r: { x: number; y: number; w: number; h: number }, by: number) => ({ x: r.x + by, y: r.y + by, w: r.w - 2 * by, h: r.h - 2 * by });
const smooth = (x: number) => clamp(x) * clamp(x) * (3 - 2 * clamp(x));
/** Which way one point is from another, as turns clockwise from straight up, as the shaders measure round a gear. */
const dirOf = (f: { x: number; y: number }, t: { x: number; y: number }) => Math.atan2(t.x - f.x, -(t.y - f.y)) / (2 * Math.PI);
const fract = (x: number) => x - Math.floor(x);
type Home = { x: number; y: number; p: number; n: number; turn: number };
/**
 * How far a link wheel of `n` teeth at L is turned to mesh with a gear at G: a tooth of one in the gap of the other where they
 * meet, and so as they turn.
 */
const mesh = (L: { x: number; y: number }, G: Home, n: number) => dirOf(L, G) + (0.5 - fract((G.turn - dirOf(G, L)) * G.n)) / n;
/** The parts of a look that a link wheel and an outline have nothing of. */
const PLAIN: Omit<GearLook, 'x' | 'y' | 'r' | 'unit' | 'style' | 'fine'> = {
  kind: 0, turn: 0, teeth: 0, there: 1, cut: 0, over: -1, ring: 0, hand: 0, colour: [0.5, 0.5, 0.5], grow: -1, age: 0,
  changed: -1, since: 0, held: 0, bigger: 0, smaller: 0, collar: 0, light: 1, float: 0, pointer: 0, knob: 0, skew: 0,
};
const colour = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
const TINTS = TRAIL_COLOURS.map(colour);
/** What each of the engine's sounds is called, in the Sound panel. */
const SOUND_NAMES = ['Kick', 'Snare', 'Hat', 'Clap', 'Rim', 'Shaker', '808', 'Keys', '', 'Bell', 'Extra'];
/** How far a link's ticker reaches in past the tips of the teeth that flick it, and the shortest it is, before U. */
const CATCHES = 18;
const SHORTEST = 24;
/** Taken off, each ticker follows the one before by this many seconds, and turns just short of halfway round to the gear across, so that two on a link do not lie as one. */
const RIPPLE = 0.02;
const SIDE = 0.48;
/** How dark everything but a lifted gear goes. */
const DUSK = 0.7;
/** One of a kind, in the middle of a sentence. */
const ONE: Record<Kind, string> = { kick: 'a kick', snare: 'a snare', hat: 'a hat', perc: 'a clap', bass: 'an 808', keys: 'some keys', extra: 'an extra' };
/** What a kind is called. */
const KIND_NAMES: Record<Kind, string> = { kick: 'Kick', snare: 'Snare', hat: 'Hat', perc: 'Perc', bass: '808', keys: 'Keys', extra: 'Extra' };
/** When a gear can play. */
const BARS = ['Every bar', '1st bar', '2nd bar'];
/** What each set of sounds is called, on its button, and like. */
const KIT_NAMES: Record<Kit, [string, string]> = { classic: ['Classic', 'round and warm'], crunchy: ['Crunchy', 'short and gritty'], heavy: ['Heavy', 'hard and deep'], dark: ['Dark', 'slow and worn'] };
/** Teeth a new gear has, by what it is: four on the floor, a backbeat, eighths, a triplet shuffle, a bass on the beat, a chord on one and three. */
const FRESH: Record<Kind, { size: number; teeth?: number[] }> = {
  kick: { size: 4 }, snare: { size: 4, teeth: [1, 3] }, hat: { size: 8 }, perc: { size: 6 }, bass: { size: 4 }, keys: { size: 2 }, extra: { size: 4, teeth: [3] },
};
/** The same drums the General MIDI map puts on these notes, for a pad or a keyboard while a drum is chosen. */
const PADS: Record<number, [Kind, number]> = {
  35: ['kick', 0.3], 36: ['kick', 0.5], 37: ['perc', 0.3], 38: ['snare', 0.5], 39: ['perc', 0.1], 40: ['snare', 0.65], 42: ['hat', 0.5], 44: ['hat', 0.4], 46: ['hat', 0.5], 56: ['perc', 0.7], 70: ['perc', 0.5], 82: ['perc', 0.54],
};
/** A resize cursor for each way out from the axle. */
const RESIZE = ['ns', 'nesw', 'ew', 'nwse'];

/** One part in the Sound panel: every gear of a kind plays through it. `slot` is the kind's place in KINDS. */
type Part = Kept;

/** How a gear moves on the screen, apart from what it plays. */
interface Motion {
  /** Where it stands as drawn, which glides to where the cluster puts it; its radius as drawn, which springs to its size, and how fast it is moving. */
  x: number;
  y: number;
  r: number;
  rv: number;
  /** How far round it was last drawn, and how much of that is to have each tooth, as it plays, at the link it is struck by. */
  turn: number;
  strike?: number;
  /** The gear at the other end of that link, if it has one. */
  by?: Gear;
  /** Coasting to a stop, from one turn to another, between two moments. */
  park?: { from: number; to: number; begin: number; end: number };
  /** Started again: spinning on from where it stood to where the drive has got to, between two moments. */
  catchUp?: { from: number; begin: number; end: number };
  /** How far it looks stopped. */
  still: number;
  /** A tooth growing back, and when it began to. */
  grow: number;
  grew: number;
  /** The tooth a hand last snapped off or put back, and when, which shines a moment. */
  changed: number;
  changedAt: number;
  /** When it was put on, for a little fall into place. */
  born: number;
  /** How far it is lifted off its axle, 0 to 1, and its way up or down between two moments; when it last came down. */
  float: number;
  fly?: { from: number; to: number; begin: number; end: number };
  landed: number;
  /** How much is there of the link it has to itself while no other gear is beside it. */
  lone: number;
  /** How far its ticker has swung clear of its teeth, 0 to 1, and how fast it is swinging. */
  away: number;
  /** The same for a bar the gear sits out. */
  out: number;
  swing: number;
  /** Where it is drawn, lifted or not, and how big its parts are then. */
  at?: Spot;
}
/** A link as drawn: the gears it joins, how big it is beside them, which side of the line between them it stands, 1 to -1, its wheels' teeth, and how much of it is there. */
interface Joint { a: Gear; b: Gear; lam: number; side: number; n: Link['n']; there: number }
/** A tooth that has snapped off and is falling. */
interface Chip { x: number; y: number; vx: number; vy: number; angle: number; spin: number; kind: number; born: number; unit: number }

/** A cluster of meshing gears that turn once a bar. Every tooth plays as it meets the grey link that strikes its gear; snap teeth off to write a groove, and size a gear to change its beat. */
export function gears(shell: Shell): Program {
  const { synth, tempo, clock } = shell;
  const settings = load(STORE, DEFAULTS);
  // It opens with a beat going, whatever was stopped on another visit.
  settings.turning = true;
  /** What has been done once, so the readout need not teach it again. Kept apart from the settings, which files and resets replace. */
  const learned = load(`${STORE}-taught`, { bits: 0 });
  const learn = (bit: number) => {
    if (learned.bits & bit) return;
    learned.bits |= bit;
    save(`${STORE}-taught`, learned);
  };
  const scene = new Scene(canvas, U);
  /** How much the stage looks like each set of sounds, as they are in KITS. */
  const look = KITS.map((k) => +(k === settings.kit));
  scene.look(look);
  const train = new Train();
  const hands = new Map<number, Hand>();
  const motions = new Map<Gear, Motion>();
  const motion = (g: Gear) => {
    let m = motions.get(g);
    if (!m) {
      motions.set(g, (m = { x: next.x, y: next.y, r: RADII[g.size] * S * 0.6, rv: 0, turn: 0, still: 0, grow: -1, grew: 0, changed: -1, changedAt: 0, born: clock(), lone: 0, out: 0, away: settings.turning ? 0 : 1, swing: 0, float: 0, landed: -Infinity }));
    }
    return m;
  };
  /** Where a gear is drawn, and how big its parts are: lifted off the bench while it is stopped. */
  const drawn = (g: Gear): Spot => {
    const m = motion(g);
    return m.at ?? { x: m.x, y: m.y, r: m.r, u: S };
  };
  const chips: Chip[] = [];
  const parts: Part[] = KINDS.map((_, slot) => ({ slot, start: 0, beats: BAR, mute: false, solo: false }));

  /** The cluster as laid out, and how much larger or smaller than its size everything is drawn, which glides. */
  let shown!: Cluster;
  let zoom = 1;
  let S = U;
  /** The outline of the next gear as drawn: its cell, the gear it is placed from and how far from it, in units before scaling, how big it is, its links, where that is on the stage, and how much of it is there. */
  const next = { cell: undefined as Cell | undefined, on: undefined as Gear | undefined, dx: 0, dy: 0, r: NEXT, size: 0, links: [] as Link[], of: '', within: undefined as Cluster | undefined, x: STAGE.width / 2, y: STAGE.height / 2, there: 0 };
  let joints: Joint[] = [];
  /** How far everything but a lifted gear has gone dark. */
  let dusk = 0;
  let drawnLinks: GearLook[] = [];

  let bass!: Tuning;
  let keys!: Tuning;
  const tune = () => {
    const make = (octave: number) => new Tuning({ ...settings, octave });
    try {
      [bass, keys] = [make(1), make(3)];
    } catch {
      Object.assign(settings, { key: DEFAULTS.key, scale: DEFAULTS.scale });
      [bass, keys] = [make(1), make(3)];
    }
  };
  const kindOf = (g: Gear) => KINDS[g.kind];
  const voice = (g: Gear) => sounds(kindOf(g), g.step, bass, keys, settings.kit);
  /** What a gear is called: its kind, or for Perc and Extra which it is. */
  const called = (g: Gear) => (kindOf(g) === 'perc' ? PERC[g.step] : kindOf(g) === 'extra' ? EXTRAS[g.step] : KIND_NAMES[kindOf(g)]);
  /** The same in the middle of a sentence. */
  const lower = (g: Gear) => called(g).toLowerCase();
  /** For a screen reader, with a letter if there are others called the same (a number would read as part of "808"). */
  const label = (g: Gear) => {
    const same = train.gears.filter((o) => called(o) === called(g));
    return same.length > 1 ? `${called(g)} ${'ABCDEFGHIJKLMNOP'[same.indexOf(g)]}` : called(g);
  };
  /** What a kind of gear at a step is set to: how it feels, "Sky" or "Dreamy", or its notes if note names are shown, "F1" or "Gm7". */
  const option = (kind: Kind, step: number) => {
    if (kind === 'perc') return PERC[step];
    if (kind === 'extra') return EXTRAS[step];
    if (kind === 'hat') return HATS[step || 1];
    if (kind !== 'bass' && kind !== 'keys') return KIND_NAMES[kind];
    // In a scale with fewer notes than it was set in, it plays the last there is.
    step = turned(step, 0, ...steps(kind, bass, keys));
    const notes = settings.names === 'all' && title(kind, step, bass, keys, true, settings.kit).slice(title(kind, step, bass, keys, false).length + 1);
    return notes || feeling(kind, step, kind === 'bass' ? bass : keys);
  };
  /** Whether what it is set to is said beside its name: a note, a chord, or a hat that opens or rolls. */
  const says = (g: Gear) => kindOf(g) === 'bass' || kindOf(g) === 'keys' || (kindOf(g) === 'hat' && g.step > 1);
  /** What is engraved on it, in capitals but for its notes, as an "m" is minor: its name, and what it is set to, if anything; a chord without what is added over it, which there is no room for: "Dm7add11" is "Dm7". */
  const engraved = (g: Gear) => {
    const kind = kindOf(g);
    const name = called(g).toUpperCase();
    if (!says(g)) return name;
    const word = option(kind, g.step);
    if (kind === 'hat' || settings.names !== 'all') return `${name} ${word.toUpperCase()}`;
    return `${name} ${kind === 'keys' ? word.replace(/(add|no|\/).*/, '').replace(/M$/, '') : word}`;
  };
  /** What it is, and what it is set to: "808 · Sky", "Keys · Dreamy", "Clap". */
  const setAt = (g: Gear) => (says(g) ? `${called(g)} · ${option(kindOf(g), g.step)}` : called(g));
  const sized = (g: Gear) => `${teethOf(g)} beats a turn`;
  /** Left and right in the room, a little. */
  const pan = (g: Gear) => 0.5 + (pans(train.gears.map((o) => RADII[o.size]), MOST, narrow)[train.gears.indexOf(g)] - 0.5) * 0.6;
  /** The step it counts as. A hat left to itself, as the opening's and older ones are, counts as shut: on eighths it all but is. */
  const stepOf = (g: Gear) => (kindOf(g) === 'hat' && !g.step ? 1 : turned(g.step, 0, ...steps(kindOf(g), bass, keys)));
  /** What it can be set to in the chooser. What it is set to is always among them, though it may be one that is no longer offered. */
  const choosable = (g: Gear) => [...new Set([...offered(kindOf(g), bass, keys), stepOf(g)])].sort((a, b) => a - b);
  /** The step `by` on from its own: for an 808 or keys through every note or chord of the scale, for the others through what there is to choose. */
  const stepOn = (g: Gear, by: number) => {
    if (says(g) && kindOf(g) !== 'hat') return turned(g.step, by, ...steps(kindOf(g), bass, keys));
    const all = choosable(g);
    return all[turned(all.indexOf(stepOf(g)), by, 0, all.length - 1)];
  };
  const stepped = (g: Gear) => steps(kindOf(g), bass, keys)[1] > steps(kindOf(g), bass, keys)[0];

  // ---- Sound ----

  /** Before the sound has started, only the press that is starting it may play. */
  const early = () => !synth.running && clock() - shell.woken() > 1;
  let ids = 0;
  /** What lately struck hits were, by their number. */
  const made = new Uint8Array(1024);
  let wheel = 0;
  const pushSound = () => {
    const { tone, space, volume, a4, bpm, swing } = settings;
    synth.send({ type: 'params', values: { tone, space, volume, bend: wheel + 12 * Math.log2(a4 / 440) } });
    tempo.set(bpm, synth.time);
    train.swing = swing;
  };
  const seconds = (beats: number) => (beats * 60) / tempo.bpm;
  /** Sends one sound. With no beat it is now. */
  function send(sound: number, pitch: number, vel: number, length: number, x: number, source = 0, beat?: number, roll?: number, bit?: number) {
    const time = beat === undefined || !synth.running ? 0 : tempo.timeAt(beat);
    made[++ids % made.length] = sound;
    const e: GearsEvent = { type: 'hit', id: ids, time, sound, pitch, vel, length, x, source, roll, bit, kit: KITS.indexOf(settings.kit) };
    if (!early()) synth.send(e);
    return ids;
  }
  /** A tooth is struck. Every gear of a kind plays through that kind's part. */
  function strike(g: Gear, k: number, beat: number) {
    sound(g, vigour(g, k), kindOf(g) === 'keys' ? train.rings(g, k, beat) : train.gap(g, k), g.kind + 2, beat);
  }
  const vigour = (g: Gear, k: number) => force(settings.kit, kindOf(g), weight(teethOf(g), k));
  /** Sends all that a gear plays at once, to ring for so many beats. */
  function sound(g: Gear, vel: number, beats: number, source?: number, beat?: number) {
    const { length, roll } = kindOf(g) === 'hat' ? rung(g.step, beats, teethOf(g), seconds(1)) : { length: seconds(beats) };
    for (const { sound, pitch, bit } of voice(g)) send(sound, pitch, vel, length, pan(g), source, beat, roll, bit);
  }
  /** The click of a tooth breaking off or going back, or of a gear finding its next size. */
  const tick = (g: Gear | undefined, up = 0) => send(SOUNDS.indexOf('tick'), up, 0.8, 0.1, g ? pan(g) : 0.5);
  /**
   * A kind has changed: what its gears were to play next is taken back, and sent again as they now are. What is due within
   * SOON may already be on its way to the speakers, where it cannot be taken back, so it is left as it was rather than heard twice.
   */
  const redo = (kind: number) => {
    const after = synth.running ? synth.time + SOON : undefined;
    synth.send({ type: 'cancel', source: kind + 2, after });
    const from = after === undefined ? beatNow() : tempo.beatAt(after);
    for (const g of train.gears) if (g.kind === kind) train.again(from, g);
  };

  const timeline = new Timeline(tempo, (pitch, id) => {
    const sound = made[id % made.length];
    return settings.names === 'all' && (sound === SOUNDS.indexOf('bass') || sound === SOUNDS.indexOf('keys')) ? keys.describe(pitch).name : SOUND_NAMES[sound];
  });
  const scope = new Scope<Part>(synth, timeline, {
    layers: ['Kick', 'Snare and perc', 'Hats', 'Bass and keys', 'Room'],
    values: (s) => [...[s.kick, s.snare, s.hats, s.tonal].map((n) => (n ? `${n} sounding` : 'silent')), `${s.reverb.toFixed(1)} s`],
    other: '', kept: 'Gear',
    wave: '#c9a36a', whole: '#f0d6a2', panel: '#121212', grid: '#262624', bars: '#4a4335', faint: '#a49c8c', text: '#f2eee6',
  });

  // ---- Time ----

  const opened = clock();
  /** The beat that is being heard. Before there is sound, gears turn all the same, silently. */
  const beatNow = () => tempo.beatAt(synth.running ? synth.time : clock() - opened);
  /** The same a little later, when it comes out of the speakers, which is when it is to be seen. */
  const beatHeard = () => (synth.running ? tempo.beatAt(synth.time - synth.latency) : beatNow());
  const turnsNow = () => train.turns(beatHeard());
  function run(until: number) {
    if (settings.turning) train.due(tempo.beatAt(until), strike);
  }
  /** Whether a gear stands still: stopped, or started a moment ago and not yet heard. */
  const parked = (g: Gear) => g.held || beatHeard() < g.back;

  // ---- The parts, and the names in the gears ----

  /** Who gets through: those soloed if there are any, otherwise those not muted. You always do. */
  const gains = Array<number>(SOURCES).fill(1);
  const signs = new Map<Gear, { el: HTMLElement; name: HTMLButtonElement; off: HTMLButtonElement; beats: HTMLElement[] }>();
  /** A part pointed at in the Sound panel, and a gear whose name is pointed at, and which of its buttons. */
  let pointed: number | undefined;
  let signed: { gear: Gear; what: 'name' | 'off' } | undefined;
  const present = () => parts.filter((p) => train.gears.some((g) => g.kind === p.slot));
  function show() {
    const there = present();
    for (const p of parts) if (!there.includes(p)) p.mute = p.solo = false;
    const soloing = there.some((p) => p.solo);
    for (const p of parts) {
      const gain = +(soloing ? p.solo : !p.mute);
      gains[p.slot + 2] = gain;
      synth.send({ type: 'level', source: p.slot + 2, level: gain });
    }
    for (const [g, sign] of signs)
      if (!train.gears.includes(g)) {
        sign.el.remove();
        signs.delete(g);
        motions.delete(g);
        if (signed?.gear === g) signed = undefined;
      }
    train.gears.forEach((g, i) => {
      let sign = signs.get(g);
      if (!sign) sign = makeSign(g);
      // In the page's order too, for the Tab key.
      if (signsEl.children[i] !== sign.el) signsEl.insertBefore(sign.el, signsEl.children[i] ?? null);
      sign.el.style.setProperty('--trail', TRAIL_COLOURS[g.kind]);
      const word = option(kindOf(g), g.step);
      sign.name.ariaLabel = `${label(g)}${word === called(g) ? '' : `, ${word}`}: change it`;
      sign.off.title = sign.off.ariaLabel = `Take the ${lower(g)} off`;
    });
    signsEl.append(addButton);
    scope.show(there, null, gains, (p) => KIND_NAMES[KINDS[p.slot]]);
  }
  function makeSign(g: Gear) {
    const button = (className: string, text: string) => Object.assign(document.createElement('button'), { type: 'button', className, textContent: text });
    const el = Object.assign(document.createElement('div'), { className: 'sign' });
    const name = button('name', '');
    const off = button('take', '×');
    el.append(name, off);
    name.ariaHasPopup = 'menu';
    name.onclick = () => choose(chosen?.gear === g ? undefined : { gear: g });
    off.onclick = () => takeOff(g);
    for (const [b, what] of [[name, 'name'], [off, 'off']] as const) {
      b.onpointerenter = () => {
        signed = { gear: g, what };
        told.till = 0;
      };
      b.onpointerleave = () => signed?.gear === g && (signed = undefined);
    }
    // The arrow keys, and a wheel, step an 808 up or down its scale, the keys through their chords, and Perc through its sounds.
    name.onkeydown = (e) => {
      if (!stepped(g)) return;
      const by = ({ ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, Home: -99, End: 99 } as Record<string, number>)[e.key];
      if (!by) return;
      e.preventDefault();
      e.stopPropagation();
      setStep(g, stepOn(g, by));
    };
    name.onwheel = (e) => {
      if (!stepped(g)) return;
      e.preventDefault();
      // A trackpad sends many small ones: a step for each notch's worth.
      wheeled += e.deltaY;
      if (Math.abs(wheeled) < 40) return;
      setStep(g, stepOn(g, wheeled < 0 ? 1 : -1));
      wheeled = 0;
    };
    // The four beats, numbered round a stopped gear, so that its teeth read in order.
    const beats = [1, 2, 3, 4].map((b) => Object.assign(document.createElement('span'), { className: 'beat', textContent: String(b), ariaHidden: 'true' }));
    el.append(...beats);
    const sign = { el, name, off, beats };
    signs.set(g, sign);
    return sign;
  }
  let wheeled = 0;
  const hear = (g: Gear) => sound(g, 0.6, 0.5);
  /** Sets an 808, keys or Perc to a step: up or down the scale, or to another sound. It plays once, so what was chosen is heard. */
  function setStep(g: Gear, to: number) {
    const [low, high] = steps(kindOf(g), bass, keys);
    to = turned(to, 0, low, high);
    if (to === g.step) return;
    shell.note('step', train.gears.indexOf(g), to);
    g.step = to;
    redo(g.kind);
    hear(g);
    prefer(kindOf(g));
    show();
    if (chosen?.gear === g) markOptions(g);
    tell(setAt(g));
    shell.touched();
  }
  /** Has a gear play in every bar, or in every other. */
  function setBars(g: Gear, to: number) {
    if (to === g.bars) return;
    shell.note('bars', train.gears.indexOf(g), to);
    g.bars = to;
    redo(g.kind);
    if (chosen?.gear === g) markOptions(g);
    tell(`${called(g)} · ${BARS[to]}`);
    shell.touched();
  }
  function takeOff(g: Gear) {
    for (const [id, h] of hands) if (h.has === 'edge' && h.gear === g) hands.delete(id);
    // The place the chooser is open for may not be one without it.
    choose(undefined);
    tell(`${called(g)} taken off`);
    // The others close the gap it leaves.
    const { cells } = arrange();
    const at = train.gears.indexOf(g);
    train.remove(g);
    closed(cells.filter((_, i) => i !== at), cells[at]).forEach((c, i) => (train.gears[i].cell = c));
    rest();
    redo(g.kind);
    show();
  }
  scope.onMix = (what, p) => {
    if (!p) return;
    const on = !p[what];
    p.mute = p.solo = false;
    p[what] = on;
    show();
  };
  scope.onPoint = (p) => (pointed = p?.slot);

  // ---- Putting gears on ----

  /** The chooser, open for a gear to put on at a place, or for one to become another kind; and the kind pointed at in it. */
  let chosen: { gear?: Gear; at?: Cell; spans?: Place[] } | undefined;
  let chooserHover: Kind | undefined;
  /** For the keyboard and for screen readers: adds a gear at the best free place. It shows only while it has the keys. */
  const addButton = Object.assign(document.createElement('button'), { type: 'button', className: 'add', title: 'Add a gear' });
  addButton.ariaLabel = 'Add a gear';
  addButton.ariaHasPopup = 'menu';
  addButton.append(Object.assign(document.createElement('span'), { textContent: 'Add gear', ariaHidden: 'true' }));
  /** Where the keyboard has moved the outline to. */
  let aimed: Place | undefined;
  const aimAt = (p?: Place) => {
    shell.note('aim', p);
    aimed = p;
  };
  addButton.onfocus = () => aimAt();
  addButton.onclick = () => choose(chosen && !chosen.gear ? undefined : { at: keyed().cell });
  // The arrow keys move the outline from one free place to the next.
  addButton.onkeydown = (e) => {
    const by = ({ ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowDown: [0, 1], ArrowLeft: [-1, 0] } as Record<string, [number, number]>)[e.key];
    if (!by) return;
    e.preventDefault();
    e.stopPropagation();
    if (!chosen) aimAt(joining((all) => onward(all, keyed(), ...by)) ?? aimed);
  };
  const choices = new Map<Kind, HTMLButtonElement>();
  /** Draws the pictures in it again, as the metals have changed. */
  const paints: (() => void)[] = [];
  /** Over the kinds, while it is open for a gear with any: the notes, chords or sounds to choose from, in one row, and the step of each. */
  let offers: number[] = [];
  const optionsEl = Object.assign(document.createElement('div'), { className: 'options', hidden: true });
  optionsEl.setAttribute('role', 'group');
  /** Under them, for any gear: whether it plays every bar, or only the first or the second of every two. */
  const barsEl = Object.assign(document.createElement('div'), { className: 'options bars', hidden: true, ariaLabel: 'When it plays' });
  barsEl.setAttribute('role', 'group');
  BARS.forEach((textContent, i) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent });
    b.setAttribute('role', 'menuitemradio');
    b.onclick = () => chosen?.gear && setBars(chosen.gear, i);
    barsEl.append(b);
  });
  chooserEl.append(optionsEl, barsEl);
  /** Whether a hand pressed one and is sliding along them. */
  let sliding = false;
  for (const up of ['pointerup', 'pointercancel']) addEventListener(up, () => {
    // Let go on another than it began on, that one would keep the keys, and the space bar would press it.
    if (sliding) optionsEl.querySelector<HTMLElement>(':focus')?.blur();
    sliding = false;
  });
  /** Lights the one it is set to, and says so. */
  function markOptions(g: Gear) {
    const at = stepOf(g);
    // Turned with the wheel or the keys to one that is not there.
    if (stepped(g) && !offers.includes(at)) return listOptions(g);
    [...optionsEl.children].forEach((b, i) => (b.ariaChecked = String(offers[i] === at)));
    [...barsEl.children].forEach((b, i) => (b.ariaChecked = String(i === g.bars)));
    optionsEl.ariaLabel = `What the ${label(g)} plays`;
    chooserEl.ariaLabel = `Change the ${lower(g)}`;
  }
  function listOptions(g?: Gear) {
    barsEl.hidden = !g;
    optionsEl.hidden = !g || !stepped(g);
    if (!g) return;
    const kind = kindOf(g);
    offers = stepped(g) ? choosable(g) : [];
    optionsEl.style.setProperty('--n', String(offers.length));
    optionsEl.replaceChildren(...offers.map((step) => {
      const b = Object.assign(document.createElement('button'), { type: 'button', textContent: option(kind, step) });
      b.setAttribute('role', 'menuitemradio');
      const pick = () => {
        if (step === g.step) hear(g);
        else setStep(g, step);
      };
      // Pressed, it plays; and sliding on over the others plays each of them.
      b.onpointerdown = (e) => {
        if (e.button) return;
        b.releasePointerCapture(e.pointerId);
        sliding = true;
        pick();
      };
      b.onpointerenter = () => sliding && step !== g.step && pick();
      // From the keyboard, or a screen reader.
      b.onclick = (e) => !e.detail && pick();
      return b;
    }));
    markOptions(g);
  }
  tune();
  for (const kind of KINDS) {
    const { size, teeth } = FRESH[kind];
    const b = Object.assign(document.createElement('button'), { type: 'button' });
    b.setAttribute('role', 'menuitem');
    const look: GearLook = {
      x: STAGE.width * 0.42, y: STAGE.height * 0.34, r: 120, kind: KINDS.indexOf(kind), turn: 0, teeth: SIZES[SIZES.indexOf(Math.min(size, 8))], there: 1,
      cut: teeth ? snapped(teeth, size) : 0, over: -1, ring: 0, hand: 0, colour: TINTS[KINDS.indexOf(kind)], grow: -1, age: 0, unit: 1,
      style: 1, changed: -1, since: 0, held: 0, bigger: 0, smaller: 0, fine: FINE[2], collar: 0, light: 1,
      float: 0, pointer: 0, knob: 0, skew: 0,
    };
    const img = Object.assign(document.createElement('img'), { alt: '' });
    const paint = () => (img.src = scene.picture(look, 160));
    paint();
    paints.push(paint);
    b.append(img, Object.assign(document.createElement('span'), { textContent: kind === 'extra' ? 'Extra' : called({ kind: KINDS.indexOf(kind), step: 0 } as Gear) }));
    b.onpointerenter = () => (chooserHover = kind);
    b.onpointerleave = () => chooserHover === kind && (chooserHover = undefined);
    b.onclick = (e) => {
      const { gear: target, at } = chosen ?? {};
      // Made into one with notes, chords or sounds of its own, it stays open for them.
      const more = target && kindOf(target) !== kind && ['bass', 'keys', 'perc', 'hat', 'extra'].includes(kind);
      if (!more) choose(undefined);
      if (target) become(target, kind);
      else put(kind, at);
      if (more) choose({ gear: target });
      // Chosen with the keyboard, the keys go back to where they were, or to the last gear there is room for.
      if (!e.detail && !more) (target ? signs.get(target)?.name : train.gears.length < MOST ? addButton : signs.get(train.gears.at(-1)!)?.name)?.focus();
      shell.touched();
    };
    choices.set(kind, b);
    chooserEl.append(b);
  }
  /** Opens the chooser, for the next gear or for a gear, or closes it. */
  function choose(what: typeof chosen) {
    chosen = what;
    // Every place the next gear may stand in there, by its size, so that all of it is seen whichever is chosen.
    if (what?.at) {
      const c = arrange();
      const cell = what.at;
      what.spans = [...new Set(KINDS.map((k) => RADII[SIZES.indexOf(FRESH[k].size)])), NEXT].map((r) => (train.gears.length ? placeIn(c, cell, r) : { ...MIDST, r }));
      shown = arrange();
    }
    chooserHover = undefined;
    chooserEl.hidden = !what;
    addButton.ariaExpanded = String(!!what && !what.gear);
    for (const [g, { name }] of signs) name.ariaExpanded = String(what?.gear === g);
    if (what) {
      const want = what.at && wanted();
      if (want) aim(want);
      const kind = what.gear && kindOf(what.gear);
      for (const [k, b] of choices) b.ariaCurrent = k === kind ? 'true' : null;
      chooserEl.ariaLabel = what.gear ? `Change the ${lower(what.gear)}` : 'What goes here?';
      listOptions(what.gear);
      placeChooser();
      // From the keyboard, the first choice takes the keys.
      const from = document.activeElement;
      if (from === addButton || (what.gear && signs.get(what.gear)?.name === from && from!.matches(':focus-visible'))) (optionsEl.querySelector<HTMLElement>('[aria-checked=true]') ?? choices.get(kind ?? 'kick')!).focus();
    }
  }
  function placeChooser() {
    if (!chosen) return;
    const g = chosen.gear;
    const m = g && drawn(g);
    const box = chooserEl.parentElement!.getBoundingClientRect();
    const put = (x: number, y: number, from: [number, number]) => {
      chooserEl.style.translate = `${x.toFixed(1)}px ${y.toFixed(1)}px`;
      chooserEl.style.transformOrigin = `${from[0].toFixed(0)}px ${from[1].toFixed(0)}px`;
    };
    const across = (w: number, x: number) => Math.max(8, Math.min(box.width - w - 8, x - w / 2));
    // Clear of the words at the top, and of the tabs and anything said over them.
    const top = narrow ? 8 : HEAD - box.top;
    const foot = Math.min(box.bottom, ...[...document.querySelectorAll('#tabs, #notices > *')].map((e) => e.getBoundingClientRect()).filter((r) => r.height).map((r) => r.top)) - box.top - 8;
    if (m) {
      // Below the gear, or above it if there is no room.
      chooserEl.classList.remove('beside');
      const [w, h] = [chooserEl.offsetWidth, chooserEl.offsetHeight];
      const at = even.shown(m.x, m.y + m.r + 14 * m.u);
      const x = across(w, at.x);
      let y = at.y;
      if (y + h > foot) y = even.shown(0, m.y - m.r - 12 * S).y - h;
      return put(x, Math.max(top, Math.min(foot - h, y)), [at.x - x, 0]);
    }
    // For the next gear, right by its outline, however big it gets: on whichever side it hides least of the gears.
    const { scale } = even.frame();
    const round = (o: { x: number; y: number; r: number }) => ({ ...even.shown(shown.x + o.x * shown.s, shown.y + o.y * shown.s), r: o.r * shown.s * scale });
    const spans = chosen.spans!.map(round);
    const about = [...shown.gears.map(round), ...spans.map((o) => ({ ...o, r: 2 * o.r }))];
    const c = spans.at(-1)!;
    const side = (by: 'x' | 'y', way: 1 | -1) => way * Math.max(...spans.map((o) => way * o[by] + o.r + 12 * shown.s * scale));
    const tries = [true, false].flatMap((beside) => {
      chooserEl.classList.toggle('beside', beside);
      const [w, h] = [chooserEl.offsetWidth, chooserEl.offsetHeight];
      const down = Math.max(top, Math.min(foot - h, c.y - h / 2));
      return (beside ? [[side('x', 1), down], [side('x', -1) - w, down]] : [[across(w, c.x), side('y', -1) - h], [across(w, c.x), side('y', 1)]]).map(([x, y]) => {
        const out = Math.max(0, 8 - x, x + w + 8 - box.width, top - y, y + h - foot);
        const hides = about.reduce((a, g) => a + Math.max(0, g.r - Math.hypot(g.x - Math.max(x, Math.min(x + w, g.x)), g.y - Math.max(y, Math.min(y + h, g.y)))), 0);
        return { beside, x: Math.max(8, Math.min(box.width - w - 8, x)), y: Math.max(top, Math.min(foot - h, y)), w, h, cost: 100 * out + hides };
      });
    });
    const { beside, x, y, w, h } = tries.reduce((a, t) => (t.cost < a.cost - 1 ? t : a));
    chooserEl.classList.toggle('beside', beside);
    put(x, y, [Math.max(0, Math.min(w, c.x - x)), Math.max(0, Math.min(h, c.y - y))]);
  }
  /** Sets the outline at a place, `by` times as far off the gear it is placed from, or in the middle. */
  function aim(want: Place, by = 1) {
    // Beside a gear, it goes along with it while they glide.
    const i = shown.gears.map((g, i) => ({ i, d: Math.hypot(g.x - want.x, g.y - want.y) - g.r })).sort((a, b) => a.d - b.d)[0]?.i;
    const from = i === undefined ? { x: 0, y: 0 } : shown.gears[i];
    const of = `${want.cell} ${want.r}`;
    if (next.of !== of || next.within !== shown) Object.assign(next, { of, within: shown, links: train.gears.length ? linksAt(shown, want) : [] });
    Object.assign(next, { cell: want.cell, on: train.gears[i], dx: (want.x - from.x) * by, dy: (want.y - from.y) * by, r: want.r, size: RADII.indexOf(want.r) });
    follow();
  }
  /** The outline goes with the gear it is placed from. */
  function follow() {
    const from = next.on ? motion(next.on) : shown;
    Object.assign(next, { x: from.x + next.dx * S, y: from.y + next.dy * S });
  }
  /** Puts a new gear of a kind on where its outline was. It comes in at once, in time, meshed. */
  function put(kind: Kind, cell?: Cell) {
    const { size, teeth } = FRESH[kind];
    const g = train.add(KINDS.indexOf(kind), size, teeth ? snapped(teeth, size) : 0, beatNow(), first(kind), beatNow());
    if (!g) return;
    g.cell = cell;
    const m = motion(g);
    Object.assign(m, { x: next.x, y: next.y, r: RADII[g.size] * S * (calm ? 1 : 0.5), turn: turnsNow() });
    // Its links are those the outline had.
    for (const l of next.links) if (train.gears[l.a]) joints.push({ a: train.gears[l.a], b: g, lam: l.lam, side: l.side, n: l.n, there: 0.4 });
    next.there = 0;
    rest();
    learn(LEARN.add);
    prefer(kind);
    show();
    tell(`${KIND_NAMES[kind] === 'Perc' ? 'Clap' : KIND_NAMES[kind]} on`);
  }
  /** Makes a gear another kind, keeping its teeth. */
  function become(g: Gear, kind: Kind) {
    const was = g.kind;
    if (was === KINDS.indexOf(kind)) return;
    g.kind = KINDS.indexOf(kind);
    g.step = first(kind);
    redo(was);
    redo(g.kind);
    prefer(kind);
    show();
    tell(`Now it's ${ONE[kind]}`);
  }

  // ---- Stopping a gear ----

  /**
   * Stops a gear: it lifts off the bench towards you, to be worked on, while the rest goes dark, and it coasts on round to its
   * first tooth, at the top, and is silent.
   */
  function halt(g: Gear) {
    if (g.held) return;
    const m = motion(g);
    const now = clock();
    train.stop(g);
    redo(g.kind);
    const to = Math.ceil(m.turn - 1e-6);
    m.park = { from: m.turn, to, begin: now, end: now + (calm ? 0 : PARK[0] + PARK[1] * (to - m.turn)) };
    m.fly = { from: m.float, to: 1, begin: now, end: now + (calm ? 0 : RISE * (1 - m.float)) };
    learn(LEARN.stop);
  }
  /**
   * Starts it again: it plays from the next tooth at once, settles back down onto its axle, and spins on as it lands to where
   * the drive has got to.
   */
  function release(g: Gear) {
    if (!g.held) return;
    train.start(g, beatNow());
    train.again(beatNow(), g);
    const m = motion(g);
    const now = clock();
    const land = calm ? 0 : LAND * Math.min(1, m.float);
    m.park = undefined;
    m.fly = { from: m.float, to: 0, begin: now, end: now + land };
    m.landed = now + land;
    if (!calm) m.catchUp = { from: m.turn, begin: now, end: now + Math.max(CATCH, land) };
  }

  /** Puts the lifted gear back. */
  function putBack() {
    const up = train.gears.find((g) => g.held);
    if (!up) return;
    release(up);
    tell('Back in');
  }

  // ---- Hands ----

  let hover: Under | undefined;
  let hoverAt: { x: number; y: number } | undefined;
  /** Whether a press where the hand is would add a gear. */
  let asked = false;
  /** Whether the last hand was a finger, which has nothing to hover with. */
  let finger = matchMedia('(hover: none)').matches;
  let told = { text: '', till: 0 };
  const tell = (text: string) => (told = { text, till: clock() + 1.4 });

  /** Which tooth of a gear is drawn nearest the direction of a point from its axle. */
  function toothAt(g: Gear, x: number, y: number) {
    const m = motion(g);
    const d = drawn(g);
    return slotAt(teethOf(g), m.turn, Math.atan2(x - d.x, -(y - d.y)) / (2 * Math.PI), train.swing);
  }
  /**
   * What is under a point on the stage, where it is drawn. A turning gear is one target, which stops it; a stopped one is
   * lifted over the rest, and is its teeth, all the way in from their tips to its hub, so that a press anywhere round it
   * changes the tooth nearest. Its hub is its name, which is a button of its own. Just outside its teeth is its edge, to size it by. How near that is, is how near it looks. While one is lifted, nothing else can be touched.
   */
  function under(x: number, y: number, touch: boolean): Under | undefined {
    const near = NEAR[touch ? 'touch' : 'mouse'] / even.frame().scale;
    const part = (g: Gear): Under | undefined => {
      const at = partAt(drawn(g), x, y, near, g.held);
      return at === 'tooth' ? { gear: g, part: at, k: toothAt(g, x, y) } : at && { gear: g, part: at };
    };
    const up = train.gears.filter((g) => g.held);
    for (const g of up.length ? up : train.gears) {
      const at = part(g);
      if (at) return at;
    }
    return undefined;
  }
  /** What a hand that is not pressing is over. Called as it moves and as the gears turn under it. */
  function point() {
    hover = hands.size || finger || !hoverAt ? undefined : under(hoverAt.x, hoverAt.y, false);
  }
  const MIDST: Place = { cell: [0, 0], x: 0, y: 0, r: NEXT, beside: 0 };
  /** The free places for the next gear, worked out once for each layout; and the best of them. */
  let open: { of?: Cluster; at: string; all: Place[] } = { at: '', all: [] };
  function room() {
    const of = arrange();
    const { scale, from } = even.frame();
    const at = `${from.x} ${from.y} ${scale}`;
    if (open.of !== of || open.at !== at) {
      const all = train.gears.length ? places(of, NEXT, inset({ ...from, w: view.width / scale, h: view.height / scale }, 0.5 * NEXT * S)) : [MIDST];
      open = { of, at, all };
    }
    return open.all;
  }
  /** The free place that `best` finds, of those where a link can join a gear to the rest. */
  function joining(best: (all: Place[]) => Place | undefined) {
    let all = room();
    for (;;) {
      const p = best(all);
      if (!p || !train.gears.length || linksAt(arrange(), p).length) return p;
      all = all.filter((o) => o !== p);
    }
  }
  const keyed = () => aimed ?? joining((all) => compact(arrange(), all, AREA)) ?? MIDST;
  /** The free place a hand at a point means, if it is near one. */
  function placeAt(x: number, y: number): Place | undefined {
    if (train.gears.length >= MOST || train.gears.some((g) => g.held)) return undefined;
    return joining((all) => nearest(arrange(), all, x, y, REACH));
  }
  /** Where the outline is now, if anywhere: where the chooser is open for, where a hand points, or where the keyboard would add. */
  function wanted(): Place | undefined {
    asked = false;
    if (chosen?.at) {
      // As big as the kind pointed at would be, so that it is seen where it will go.
      const r = chooserHover ? RADII[SIZES.indexOf(FRESH[chooserHover].size)] : NEXT;
      return train.gears.length ? { ...placeIn(arrange(), chosen.at, r), cell: chosen.at } : { ...MIDST, r };
    }
    const hand = chosen || hands.size || hover || finger || !hoverAt ? undefined : placeAt(hoverAt.x, hoverAt.y);
    asked = !!hand;
    if (hand || !train.gears.length) return hand ?? MIDST;
    return document.activeElement === addButton && addButton.matches(':focus-visible') && !train.gears.some((g) => g.held) && train.gears.length < MOST ? keyed() : undefined;
  }
  function showCursor() {
    const h = [...hands.values()].at(-1);
    let cursor = 'plate';
    if (h) cursor = h.has === 'edge' ? resizeAt(h.gear) : h.has === 'teeth' ? 'tooth' : 'plate';
    else if (asked) cursor = 'tooth';
    else if (hover) cursor = hover.part === 'edge' ? resizeAt(hover.gear) : 'tooth';
    if (canvas.dataset.cursor !== cursor) canvas.dataset.cursor = cursor;
  }
  /** The resize cursor that points out from a gear's axle to where the hand is. */
  function resizeAt(g: Gear) {
    if (!hoverAt) return 'ew';
    const m = drawn(g);
    const a = Math.atan2(hoverAt.y - m.y, hoverAt.x - m.x);
    return RESIZE[(Math.round(((a / Math.PI) * 4 + 8) % 4) + 2) % 4];
  }

  /** A tooth snapped off or put back, heard and seen. On a stopped gear, one put back is played, so what is written is heard. */
  function toothChanged(g: Gear, k: number) {
    const there = whole(g, k);
    if (!g.held) redo(g.kind);
    tick(g, there ? 3 : -3);
    if (train.preview(g, k)) sound(g, vigour(g, k), Math.min(1, train.gap(g, k)));
    learn(LEARN.snap);
    tell(there ? 'Tooth back on' : 'Snapped off');
    const m = motion(g);
    const d = drawn(g);
    [m.changed, m.changedAt] = [k, clock()];
    if (there) [m.grow, m.grew] = [k, clock()];
    else {
      if (m.grow === k) m.grow = -1;
      const a = angleOf(teethOf(g), k, m.turn, train.swing) * 2 * Math.PI;
      const [ox, oy] = [Math.sin(a), -Math.cos(a)];
      const r = d.r - DEPTH * d.u * 0.35;
      chips.push({ x: d.x + ox * r, y: d.y + oy * r, vx: ox * 90 * d.u + (Math.random() - 0.5) * 40 * d.u, vy: oy * 90 * d.u - 60 * d.u, angle: -a, spin: (Math.random() - 0.5) * 12, kind: g.kind, born: clock(), unit: d.u });
      if (chips.length > 16) chips.shift();
    }
  }
  /** When the tickers were last swung in or away. */
  let swung = -Infinity;
  /** Swings every ticker in among the teeth, or clear of them, where the gears go on turning and nothing sounds. */
  function engage(on: boolean) {
    if (on === settings.turning) return;
    settings.turning = on;
    swung = clock();
    if (on) train.skip(beatNow());
    else KINDS.forEach((_, i) => synth.send({ type: 'cancel', source: i + 2 }));
    save(STORE, settings);
    syncButtons();
  }
  const prefer = (kind: Kind) => {
    if (settings.kind === kind) return;
    settings.kind = kind;
    save(STORE, settings);
  };

  canvas.onpointerdown = (e) => {
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    const { x, y } = even.at(e);
    hoverAt = { x, y };
    finger = e.pointerType === 'touch';
    const base = { down: { x: e.clientX, y: e.clientY }, moved: false };
    // A click away from the chooser closes it, and does nothing else.
    if (chosen) {
      choose(undefined);
      hands.set(e.pointerId, { ...base, has: 'nothing' });
      return;
    }
    const at = under(x, y, finger);
    if (!at) {
      // Off a lifted gear, it puts it back, and that is all. Near a free place, it adds a gear there.
      const place = placeAt(x, y);
      if (train.gears.some((g) => g.held)) putBack();
      else if (place) choose({ at: place.cell });
      hands.set(e.pointerId, { ...base, has: 'nothing' });
    } else {
      const g = at.gear;
      prefer(kindOf(g));
      if (at.part === 'tooth') {
        const there = !whole(g, at.k);
        train.set(g, at.k, there);
        toothChanged(g, at.k);
        hands.set(e.pointerId, { ...base, has: 'teeth', there, last: `${train.gears.indexOf(g)}:${at.k}` });
      } else if (at.part === 'edge') {
        const m = motion(g);
        const d = drawn(g);
        // While it is sized, the cluster keeps its scale, and the gear its place.
        const hold = { k: zoom, x: m.x, y: m.y };
        hands.set(e.pointerId, { ...base, has: 'edge', gear: g, from: Math.hypot(x - d.x, y - d.y), size: g.size, pin: { x: d.x, y: d.y }, hold });
        tell(sized(g));
      } else {
        // Clicked, it stops so that its teeth can be changed; clicked again, it starts.
        if (g.held) {
          release(g);
          tell('Back in');
        } else {
          halt(g);
          tell(`${finger ? 'Tap' : 'Click'} the teeth to snap them off or put them back`);
        }
        hands.set(e.pointerId, { ...base, has: 'nothing' });
      }
    }
    showCursor();
    shell.touched();
  };
  canvas.onpointermove = (e) => {
    const h = hands.get(e.pointerId);
    const { x, y } = even.at(e);
    hoverAt = { x, y };
    if (!h) {
      if (e.pointerType === 'touch') return;
      finger = false;
      const was = hover && `${train.gears.indexOf(hover.gear)}${hover.part}`;
      point();
      // What was said of the last thing done gives way to what the hand is over now: at once if it is over something else.
      told.till = (hover && `${train.gears.indexOf(hover.gear)}${hover.part}`) === was ? Math.min(told.till, clock() + 0.4) : 0;
      return showCursor();
    }
    h.moved ||= Math.hypot(e.clientX - h.down.x, e.clientY - h.down.y) > 6;
    if (h.has === 'teeth') {
      // One stroke snaps off, or puts back, every tooth it crosses, as the first.
      const at = under(x, y, e.pointerType === 'touch');
      const key = at?.part === 'tooth' && `${train.gears.indexOf(at.gear)}:${at.k}`;
      if (at?.part === 'tooth' && key !== h.last) {
        h.last = key as string;
        if (train.set(at.gear, at.k, h.there)) toothChanged(at.gear, at.k);
      }
    } else if (h.has === 'edge') {
      // Every size is the same pull further on, whatever its radius.
      const g = h.gear;
      const size = Math.max(0, Math.min(SIZES.length - 1, h.size + Math.round((Math.hypot(x - h.pin.x, y - h.pin.y) - h.from) / (STEP * drawn(g).u))));
      if (size !== g.size) {
        tick(g, size > g.size ? 2 : -2);
        train.resize(g, size);
        if (!g.held) redo(g.kind);
        learn(LEARN.size);
        tell(sized(g));
      }
    }
    showCursor();
  };
  const lift = (e: PointerEvent) => {
    const h = hands.get(e.pointerId);
    if (!h) return;
    hands.delete(e.pointerId);
    if (h.has === 'edge') rest();
    if (e.pointerType === 'touch') hover = hoverAt = undefined;
    else point();
    showCursor();
  };
  canvas.onpointerup = lift;
  canvas.onpointercancel = lift;
  canvas.onpointerleave = () => {
    if (!hands.size) hover = hoverAt = undefined;
  };
  canvas.oncontextmenu = (e) => e.preventDefault();
  const shut = () => {
    shell.note('shut');
    choose(undefined);
  };
  // A press anywhere else closes the chooser too. One on the gears is theirs to take, and does only that.
  document.addEventListener('pointerdown', (e) => {
    const on = e.target as Node;
    if (chosen && on !== canvas && !chooserEl.contains(on) && !signsEl.contains(on)) shut();
  }, true);
  // Escape closes the chooser before it stops everything; Enter starts every stopped gear.
  addEventListener('keydown', (e) => {
    if (canvas.closest('main')!.hidden || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Escape' && chosen) {
      e.stopImmediatePropagation();
      const back = chosen.gear ? signs.get(chosen.gear)?.name : addButton;
      const focus = chooserEl.contains(document.activeElement);
      shut();
      if (focus) back?.focus();
    } else if (e.key === 'Enter' && !(e.target as HTMLElement).matches('button, input, select, textarea') && train.gears.some((g) => g.held)) {
      e.preventDefault();
      shell.note('putBack');
      putBack();
    }
  }, true);

  // ---- Keys ----

  /** Notes that keys are holding, and those the pedal is. */
  const held = new Map<string, { ids: number[]; pitch: number; sound: number }>();
  const sustained = new Set<number>();
  let pedal = false;
  const shiftBy = { col: 0, row: 0 };
  const damp = (id: number) => synth.send({ type: 'damp', id });
  const drum = (kind: Kind) => kind !== 'bass' && kind !== 'keys';
  /** A drum played from the keys, tuned by `at`, 0..1 from low to high: Perc is a clap, a rim, a shaker or a bell by it, and Extra one of its pack. */
  const drumAt = (kind: Kind, at: number) => {
    if (kind === 'extra') return sounds('extra', Math.floor(at * EXTRAS.length), bass, keys);
    const which = Math.min(PERC.length - 1, Math.floor(at * PERC.length));
    return kind === 'perc' ? sounds('perc', which, bass, keys).map((s) => ({ ...s, pitch: s.pitch || (at * PERC.length - which - 0.5) * 4 })) : sounds(kind, 0, bass, keys).map((s) => ({ ...s, pitch: (at - 0.5) * 6 }));
  };
  /** Plays sounds at once, held until the key comes up: an 808 or a chord fades then, and a hat closes. */
  function play(key: string, all: { sound: number; pitch: number; bit?: number }[], vel: number, at: number) {
    const ids = all.map(({ sound, pitch, bit }) => send(sound, pitch, vel, 30, at, 0, undefined, undefined, bit));
    held.set(key, { ids, pitch: all[0].pitch, sound: all[0].sound });
  }
  const note = (kind: 'bass' | 'keys', pitch: number) => [{ sound: SOUNDS.indexOf(kind), pitch }];

  const syncButtons = () => {
    kitButton.textContent = KIT_NAMES[settings.kit][0];
    kitButton.dataset.kit = settings.kit;
    motor.setAttribute('aria-pressed', String(settings.turning));
    shell.renamed();
  };
  motor.onclick = () => {
    engage(!settings.turning);
    tell(settings.turning ? 'Tickers back on' : 'Tickers off');
  };
  kitButton.onclick = () => {
    settings.kit = KITS[(KITS.indexOf(settings.kit) + 1) % KITS.length];
    save(STORE, settings);
    // What rings goes on ringing as it is, and all that is still to come is sent again.
    KINDS.forEach((_, i) => redo(i));
    // With the tickers off, one kick says what it is now like.
    if (!settings.turning) send(SOUNDS.indexOf('kick'), 0, 0.9, 1, 0.5);
    if (chosen?.gear) listOptions(chosen.gear);
    syncButtons();
    tell(KIT_NAMES[settings.kit].join(', '));
  };
  const empty = () => {
    KINDS.forEach((_, i) => synth.send({ type: 'cancel', source: i + 2 }));
    train.gears.length = 0;
    hands.clear();
    chips.length = 0;
    choose(undefined);
    show();
  };
  document.getElementById('strip')!.onclick = empty;
  /** What there is when it is first opened. */
  const begin = (beat: number) => {
    empty();
    train.origin = Math.floor(beat / BAR) * BAR;
    for (const s of START) train.add(KINDS.indexOf(s.kind), s.size, snapped(s.teeth, s.size), beat);
    settle();
    show();
  };

  // ---- Laying out the cluster ----

  /** Where everything is laid out now. */
  function arrange() {
    const h = [...hands.values()].find((h) => h.has === 'edge');
    const { scale, from } = even.frame(played.in);
    const y = narrow ? AREA.y : Math.max(AREA.y, (HEAD - played.in.top) / scale + from.y);
    return layout(train.gears.map((g) => ({ r: RADII[g.size], cell: g.cell })), { ...AREA, y, h: AREA.y + AREA.h - y }, U, MOST, h?.has === 'edge' ? { ...h.hold, i: train.gears.indexOf(h.gear) } : undefined, chosen?.spans);
  }
  /** Every gear keeps from now on the cell it has been laid out in. */
  function rest() {
    const { cells } = arrange();
    train.gears.forEach((g, i) => (g.cell = cells[i]));
    aimed = undefined;
  }
  /** Puts everything where it is laid out at once, as on opening. */
  function settle() {
    rest();
    shown = arrange();
    zoom = shown.k;
    S = U * zoom;
    train.gears.forEach((g, i) => Object.assign(motion(g), { ...shown.at[i], r: RADII[g.size] * S, rv: 0, born: -Infinity, strike: undefined }));
    joints = shown.links.map((l) => ({ ...l, a: train.gears[l.a], b: train.gears[l.b], there: 1 }));
  }
  tune();
  begin(0);
  // For checks in a browser: where each gear is drawn, in the window, and what it has.
  if (import.meta.env.DEV)
    Object.assign(window, {
      gearsNow: () => train.gears.map((g) => {
        const m = motion(g);
        const { scale } = even.frame();
        const d = drawn(g);
        const [c, home] = [even.shown(d.x, d.y), even.shown(m.x, m.y)];
        return {
          x: c.x + view.left, y: c.y + view.top, r: d.r * scale, s: d.u * scale, home: { x: home.x + view.left, y: home.y + view.top, r: m.r * scale }, float: m.float,
          hub: boss(d.r, d.u) * scale, step: g.step, teeth: teethOf(g), cut: g.snapped[g.size], held: g.held, bars: g.bars, out: m.out, turn: m.turn, strike: m.strike, by: m.by && train.gears.indexOf(m.by), cell: g.cell, swing: train.swing, kind: KINDS[g.kind],
        };
      }),
      // The outline of the next gear, in the window, and how much of it is there.
      gearsNext: () => {
        const c = even.shown(next.x, next.y);
        return { x: c.x + view.left, y: c.y + view.top, r: next.r * S * even.frame().scale, there: next.there, cell: next.cell, links: next.links.map((l) => l.a) };
      },
      // Every free place, and which gears are linked.
      gearsRoom: () => room().map((p) => {
        const c = even.shown(shown.x + p.x * shown.s, shown.y + p.y * shown.s);
        return { x: c.x + view.left, y: c.y + view.top, cell: p.cell, beside: p.beside };
      }),
      gearsJoints: () => joints.map((j) => [train.gears.indexOf(j.a), train.gears.indexOf(j.b)]),
      // And each link wheel, in the window.
      gearsLinks: () => drawnLinks.map((w) => {
        const { scale } = even.frame();
        const c = even.shown(w.x, w.y);
        return { x: c.x + view.left, y: c.y + view.top, r: (w.r - PITCH * w.unit) * scale, teeth: w.fine, style: w.style };
      }),
    });

  // ---- Drawing ----

  let lastClock = clock();
  /** How far a gear the drive has turned `turn` turns has gone on since a tooth of it was last at its link, in turns, or -1 if it has none. */
  function passed(g: Gear, turn: number) {
    let since = -1;
    for (let i = 0; i < teethOf(g); i++) if (whole(g, i)) {
      const s = fract(turn - place(teethOf(g), i, train.swing));
      if (since < 0 || s < since) since = s;
    }
    return since;
  }

  // ---- The readout ----

  const readoutEl = document.getElementById('readout')!;
  /** With nothing in hand: the next thing to learn, until each has been done once. */
  function coach() {
    if (film || !document.body.classList.contains('awake') || document.body.classList.contains('fresh')) return '';
    const press = finger ? 'Tap' : 'Click';
    if (!train.gears.length) return `${press} the outline to start with a gear`;
    if (!(learned.bits & LEARN.stop)) return `${press} a gear to pick it up`;
    if (!(learned.bits & LEARN.snap)) return train.gears.some((g) => g.held) ? `${press} a tooth to snap it off` : `${press} a gear to pick it up`;
    if (!(learned.bits & LEARN.size)) return 'Pull the ring round a gear to make it bigger';
    if (!(learned.bits & LEARN.add)) return finger ? 'Tap next to a gear to add another' : 'Click next to a gear to add another';
    return '';
  }
  /** What the hand would do, or is doing, in words. */
  function say(now: number) {
    if (now < told.till) return told.text;
    const key = [...held.values()].at(-1);
    if (key) return key.sound === SOUNDS.indexOf('bass') || key.sound === SOUNDS.indexOf('keys') ? keys.spell(key.pitch) : SOUND_NAMES[key.sound];
    const h = [...hands.values()].at(-1);
    if (h?.has === 'edge') return `${sized(h.gear)} · pull out for more, push in for less`;
    if (h?.has === 'teeth') return h.there ? 'Putting teeth back' : 'Snapping teeth off';
    if (chosen) {
      const g = chosen.gear;
      if (chooserHover) return g ? `Swap it for ${ONE[chooserHover]}` : `Add ${ONE[chooserHover]}`;
      if (!g) return 'What goes here?';
      return { bass: 'Pick a note', keys: 'Pick a chord', perc: 'Pick a sound', hat: 'Pick a sound', extra: 'Pick a sound' }[kindOf(g) as 'bass'] ?? `Swap the ${lower(g)} for something else`;
    }
    if (signed) {
      const g = signed.gear;
      if (signed.what === 'off') return `Take the ${lower(g)} off`;
      return `${setAt(g)} · ${finger ? 'tap' : 'click'} to change it`;
    }
    if (!hover || !hoverAt) {
      const still = train.gears.find((g) => g.held);
      if (still) return `${finger ? 'Tap' : 'Click'} anywhere else to put it back`;
      return asked && train.gears.length ? 'Click to add a gear' : coach();
    }
    const g = hover.gear;
    const press = finger ? 'Tap' : 'Click';
    if (hover.part === 'edge') return `${sized(g)} · pull out for more, push in for less`;
    if (hover.part === 'tooth') return `${press} to ${whole(g, hover.k) ? 'snap it off' : 'put it back'}`;
    return `${press} to ${g.held ? 'put the' : 'pick up the'} ${lower(g)}${g.held ? ' back' : ''}`;
  }

  return {
    acts: {
      step: (i: number, to: number) => train.gears[i] && setStep(train.gears[i], to),
      bars: (i: number, to: number) => train.gears[i] && setBars(train.gears[i], to),
      aim: aimAt, shut, putBack,
    },
    settings, defaults: DEFAULTS, store: STORE, groups: GROUPS, scope, settles: 1,
    changed(which) {
      if (!which || ['key', 'scale', 'temperament'].includes(which)) tune();
      pushSound();
      // Every tooth still to come may now fall elsewhere, or sound otherwise.
      if (!which || ['key', 'scale', 'temperament', 'swing', 'bpm', 'a4'].includes(which)) KINDS.forEach((_, i) => redo(i));
      show();
      if (chosen?.gear) listOptions(chosen.gear);
      syncButtons();
    },
    hint() {
      const text = (press: string) => `Every tooth is a beat. ${press} a gear to pick it up and change its teeth. ${press} next to one to add another.`;
      return { mouse: text('Click'), touch: text('Tap') };
    },
    reset() {
      Object.assign(settings, DEFAULTS);
      Object.assign(shiftBy, { col: 0, row: 0 });
      hands.clear();
      begin(beatNow());
    },
    wake() {
      train.skip(beatNow());
      pushSound();
      show();
    },
    layout() {
      scene.resize();
      placeChooser();
    },
    play: run,
    keys: {
      // While a drum is chosen, pads play the drums General MIDI puts there, and the rest that drum, tuned. Otherwise they play the 808, two octaves down, or the piano.
      note(key, midi, vel) {
        const { kind } = settings;
        const [as, at] = drum(kind) ? (PADS[midi] ?? [kind, clamp((midi - 36) / 60)]) : [kind, 0.5];
        if (drum(as)) return play(key, drumAt(as, at), vel, at);
        play(key, kind === 'bass' ? note('bass', bass.tune(midi - 24)) : note('keys', keys.tune(midi)), vel, clamp((midi - 36) / 60));
      },
      // While a drum is chosen, the rows are kick, snare, hat and perc, tuned from left to right, or for an Extra its pack. Otherwise the 808's notes, or a chord on each step of the scale.
      place(key, col, row, vel) {
        const { kind } = settings;
        if (kind === 'extra') {
          const at = (((col + shiftBy.col) % EXTRAS.length) + 0.5) / EXTRAS.length;
          return play(key, drumAt(kind, at), vel, at);
        }
        if (drum(kind)) {
          const at = clamp((col + shiftBy.col + 0.5) / 12);
          return play(key, drumAt(KINDS[Math.min(3, row + shiftBy.row)], at), vel, at);
        }
        const tuning = kind === 'bass' ? bass : keys;
        const i = Math.max(0, col + shiftBy.col + (row + shiftBy.row) * tuning.size);
        const at = clamp(((i % columns(tuning)) + 0.5) / columns(tuning));
        play(key, kind === 'bass' ? note('bass', tuning.note(i).pitch) : settings.kit === 'heavy' ? note('keys', keys.note(i + keys.size).pitch) : chord(keys, i, VOICED[settings.kit]).flatMap((p) => note('keys', p)), vel, at);
      },
      shift(cols, rows) {
        shiftBy.col = Math.max(0, Math.min(keys.size - 1, shiftBy.col + cols));
        shiftBy.row = Math.max(0, Math.min(3, shiftBy.row + rows));
        return { ...shiftBy };
      },
      up(key) {
        const note = held.get(key);
        if (!note) return;
        held.delete(key);
        for (const id of note.ids) {
          if (pedal) sustained.add(id);
          else damp(id);
        }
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
        for (const { ids } of held.values()) ids.forEach(damp);
        sustained.forEach(damp);
        held.clear();
        sustained.clear();
      },
      release(which = () => true) {
        for (const key of [...held.keys()]) if (which(key)) this.up(key);
        if (which('pedal')) this.setPedal(false);
      },
    },
    draw(dt) {
      const now = clock();
      const step = Math.min(0.1, Math.max(0, now - lastClock));
      lastClock = now;
      const turns = turnsNow();
      // Everything glides to where it is laid out, and grows or shrinks with what there is.
      const l = (shown = arrange());
      const towards = (a: number, b: number, rate = 11) => (calm ? b : a + (b - a) * (1 - Math.exp(-step * rate)));
      zoom = towards(zoom, l.k);
      S = U * zoom;
      const looks: GearLook[] = [];
      const floats: GearLook[] = [];
      const tickers: GearLook[] = [];
      const seen = (g: Gear) => (gains[g.kind + 2] ? 1 : 0.4) * (pointed !== undefined && pointed !== g.kind ? 0.55 : 1);
      // While a gear is stopped, it is lifted into the light, and all the rest goes dark.
      const benched = train.gears.some((g) => g.held);
      dusk = towards(dusk, +benched, 10);
      const dim = 1 - DUSK * dusk;
      train.gears.forEach((g, i) => {
        const m = motion(g);
        m.x = towards(m.x, l.at[i].x);
        m.y = towards(m.y, l.at[i].y);
        // Its size springs to the next one, just past it and back.
        const R = RADII[g.size] * S;
        if (calm) m.r = R;
        else {
          m.rv += ((R - m.r) * 520 - m.rv * 26) * step;
          m.r += m.rv * step;
        }
      });
      // The links go with the gears they join: a new one comes in, one no longer needed goes.
      for (const { a, b, lam, side, n } of l.links) {
        const [A, B] = [train.gears[a], train.gears[b]];
        let j = joints.find((j) => j.a === A && j.b === B);
        if (!j) joints.push((j = { a: A, b: B, lam, side, n, there: 0 }));
        Object.assign(j, { n, lam: towards(j.lam, lam), side: towards(j.side, side), there: towards(j.there, 1.001, 12) });
      }
      joints = joints.filter((j) => {
        const [a, b] = [train.gears.indexOf(j.a), train.gears.indexOf(j.b)];
        if (a < 0 || b < 0) return false;
        if (!l.links.some((o) => o.a === a && o.b === b)) j.there = towards(j.there, -0.01, 20);
        return j.there > 0;
      });
      /** Where a link's axle is, `lam` as big as two gears, and the radii its wheels mesh at from there. While they glide, it moves aside or stretches; it always touches both. */
      const between = (A: Omit<Home, 'turn'>, B: Omit<Home, 'turn'>, lam: number, side: number) => {
        const [da, db] = [A.p * (1 + lam), B.p * (1 + lam)];
        const [f, t] = [axle(A, B, da, db, 1), axle(A, B, da, db, -1)];
        const k = (1 + side) / 2;
        const [x, y] = [t.x + (f.x - t.x) * k, t.y + (f.y - t.y) * k];
        return { x, y, ra: Math.max(1, Math.hypot(x - A.x, y - A.y) - A.p), rb: Math.max(1, Math.hypot(x - B.x, y - B.y) - B.p) };
      };
      const pitch = (g: Gear) => ({ x: motion(g).x, y: motion(g).y, p: motion(g).r - PITCH * S, n: FINE[g.size] });
      const stands = joints.map((j) => ({ j, L: between(pitch(j.a), pitch(j.b), j.lam, j.side) }));
      /** Where the link stands that a gear on its own has, for its ticker: at its right, half its size. */
      const beside = (g: Gear) => {
        const { x, y, p } = pitch(g);
        return { x: x + 1.5 * p, y, ra: p / 2, rb: p / 2 };
      };
      /** Where each gear is struck: on a link, how far that reaches towards it, and how much of it is there. */
      const marks = new Map<Gear, { L: { x: number; y: number }; r: number; there: number }>();
      train.gears.forEach((g, i) => {
        const m = motion(g);
        // It is struck by the link to its earliest neighbour, and by that one until it goes; alone, by one of its own at the right.
        const mine = l.links.filter((k) => k.a === i || k.b === i).map((k) => train.gears[k.a === i ? k.b : k.a]);
        if (!m.by || !mine.includes(m.by)) m.by = mine.sort((p, q) => train.gears.indexOf(p) - train.gears.indexOf(q))[0];
        const s = m.by && stands.find(({ j }) => (j.a === g && j.b === m.by) || (j.b === g && j.a === m.by));
        m.lone = towards(m.lone, mine.length ? -0.01 : 1, 12);
        const to = s ? dirOf(m, s.L) : 0.25;
        m.strike ??= to;
        const off = to - m.strike - Math.round(to - m.strike);
        m.strike = towards(m.strike, m.strike + off, 9);
        if (s) marks.set(g, { L: s.L, r: s.j.a === g ? s.L.ra : s.L.rb, there: s.j.there * (1 - smooth(Math.abs(off) * 30)) });
        else if (m.lone > 0) marks.set(g, { L: beside(g), r: beside(g).ra, there: m.lone });
        const at = turns + m.strike;
        // Stopped, it stands still, its first tooth at the top. Started again, it spins quickly on, forwards, to where
        // the drive has got to. Otherwise the drive turns it.
        const c = m.catchUp;
        if (g.held || (m.park && now < m.park.end)) {
          const p = m.park;
          if (p) m.turn = p.from + (p.to - p.from) * (1 - (1 - clamp((now - p.begin) / Math.max(1e-3, p.end - p.begin))) ** 3);
        } else if (c && now < c.end) {
          const ahead = c.from + ((((at - c.from) % 1) + 1) % 1);
          m.turn = c.from + (ahead - c.from) * (1 - (1 - clamp((now - c.begin) / (c.end - c.begin))) ** 3);
        } else {
          m.turn = at;
          m.catchUp = undefined;
        }
        if (!parked(g) && m.park && now >= m.park.end) m.park = undefined;
        m.still = towards(m.still, +g.held, 12);
        // Up, it eases out a touch past where it hangs and back; down, it falls, faster as it goes.
        const f = m.fly;
        if (f) {
          const t = clamp((now - f.begin) / Math.max(1e-3, f.end - f.begin));
          m.float = f.from + (f.to - f.from) * (f.to > f.from ? 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2 : t * t);
          if (t >= 1) [m.float, m.fly] = [f.to, undefined];
        }
      });
      // Where each is drawn: those stopped lifted off, hovering a little; one just down settles.
      const spots = lifted(train.gears.map((g) => ({ x: motion(g).x, y: motion(g).y, r: motion(g).r, u: S })), train.gears.map((g) => motion(g).float), inset(AREA, 14 * S));
      train.gears.forEach((g, i) => {
        const m = motion(g);
        const at = spots[i];
        if (!calm) {
          at.y += Math.sin(now * 1.7 + i * 1.9) * 1.6 * at.u * Math.min(1, m.float);
          const since = now - m.landed;
          if (since > 0 && since < 0.6) {
            const k = 1 - 0.03 * Math.exp(-since * 10) * Math.sin(since * 38);
            [at.r, at.u] = [at.r * k, at.u * k];
          }
        }
        m.at = at;
      });
      // The outline of the next gear is at the free place nearest the hand. It jumps from one to the next, coming in a little
      // from outside, and goes; it grows or shrinks to the kind pointed at in the chooser.
      point();
      const want = wanted();
      const came = want && (!next.cell || next.cell[0] !== want.cell[0] || next.cell[1] !== want.cell[1] || next.there < 0.02);
      if (came) next.there = 0;
      if (want) {
        const { dx, dy, r } = next;
        aim(want);
        const [k, by] = [came ? 1.07 : 1, came ? 0 : 30];
        for (const [key, was] of [['dx', dx], ['dy', dy], ['r', r]] as const) next[key] = by ? towards(was, next[key], by) : next[key] * (key === 'r' || calm ? 1 : k);
      }
      if (next.on && !train.gears.includes(next.on)) Object.assign(next, { on: undefined, there: 0 });
      next.there = towards(next.there, +!!want, want ? 18 : 26);
      follow();
      const ghosted = next.there > 0.01 ? { hand: chosen?.at ? 2 : asked ? 1 : 0, there: next.there } : undefined;

      // The links' wheels, from where the gears are as drawn: each of the two meshes one gear, sized so that both turn once a
      // bar, and turned so that its teeth fall between that gear's. Between two gears of a size they are one wheel, whose teeth
      // are a hair closer on one side than on the other if they must be to fall between both.
      const wheels: GearLook[] = [];
      const link = (A: Home, B: Home, L: ReturnType<typeof between>, [na, nb]: Link['n'], there: number, light: number, outline?: number) => {
        const [a, b] = [mesh(L, A, na), mesh(L, B, nb)];
        const wheel = (r: number, n: number, turn: number): GearLook => ({
          ...PLAIN, x: L.x, y: L.y, r: r + PITCH * S, turn, there, hand: outline ?? 0, unit: S, style: outline === undefined ? 5 : 6, fine: n, light,
        });
        if (na === nb) return void wheels.push({ ...wheel((L.ra + L.rb) / 2, na, a), pointer: dirOf(L, A), knob: dirOf(L, B), skew: ((b - a) * na - Math.round((b - a) * na)) / na });
        // The bigger wheel lies under the smaller, a little in its shade.
        const [under, over] = [wheel(L.ra, na, a), wheel(L.rb, nb, b)].sort((p, q) => q.r - p.r);
        wheels.push({ ...under, light: light * 0.82 }, over);
      };
      const home = (g: Gear): Home => ({ ...pitch(g), turn: turns + (motion(g).strike ?? 0) });
      for (const { j, L } of stands) link(home(j.a), home(j.b), L, j.n, smooth(j.there), dim);
      for (const g of train.gears) if (motion(g).lone > 0) link(home(g), home(g), beside(g), [FINE[g.size] / 2, FINE[g.size] / 2], smooth(motion(g).lone), dim);
      if (ghosted) {
        const G: Home = { x: next.x, y: next.y, p: (next.r - PITCH) * S, n: FINE[next.size], turn: turns };
        for (const k of next.links) {
          const A = train.gears[k.a] && home(train.gears[k.a]);
          if (A) link(A, G, between(A, G, k.lam, k.side), k.n, ghosted.there, 1, ghosted.hand);
        }
      }
      showCursor();
      train.gears.forEach((g, i) => {
        const m = motion(g);
        const d = drawn(g);
        const h = [...hands.values()].find((h) => h.has === 'edge' && h.gear === g);
        const on = !hands.size && !chosen && hover?.gear === g ? hover : undefined;
        const age = now - m.grew;
        if (m.grow >= 0 && age > 0.4) m.grow = -1;
        // A hand on it shows a faint collar round it, where to take hold to size it; near its edge, or pulling it, the collar
        // brightens, with the sizes either side of it.
        const sizing = h?.has === 'edge' || on?.part === 'edge';
        const ghost = (i: number) => (sizing && i >= 0 && i < RADII.length ? RADII[i] * d.u : 0);
        const collar = sizing ? 1 : on || (signed?.gear === g && !chosen) ? 0.4 : 0;
        const look: GearLook = {
          x: d.x, y: d.y, r: d.r, kind: g.kind, turn: m.turn, teeth: teethOf(g), there: seen(g) * smooth((now - m.born) / 0.25 + 0.2),
          cut: g.snapped[g.size], over: on?.part === 'tooth' ? on.k : -1, ring: collar ? d.r + 12 * d.u : 0, hand: h ? 2 : on || signed?.gear === g || chosen?.gear === g ? 1 : 0, colour: TINTS[g.kind],
          grow: m.grow, age, unit: d.u, style: 0,
          changed: now - m.changedAt < 0.6 ? m.changed : -1, since: now - m.changedAt, held: m.still, bigger: ghost(g.size + 1), smaller: ghost(g.size - 1),
          fine: FINE[g.size], collar, light: dim + (1 + 0.15 * dusk - dim) * Math.min(1, m.float),
          float: 0, pointer: 0, knob: 0, skew: 0, name: engraved(g), shine: gains[g.kind + 2] ? 1 : 0,
        };
        // Where it is struck, a sprung steel finger on the link's axle reaches in among its teeth. Each flicks it as it plays.
        const mark = marks.get(g);
        if (mark) {
          // Taken from when a tooth first touches it, a little before it is there.
          const [round, half] = [2 * Math.PI * m.r, HALF * S];
          const since = passed(g, m.turn - (m.strike ?? 0) + half / round);
          const less = shorter(teethOf(g));
          const clear = mark.r - (PITCH - less) * S;
          const long = Math.max(SHORTEST * S, clear + (CATCHES - less / 2) * S);
          const flick = calm || since < 0 || m.float > 0 ? LEAN : ticker(long, clear, since * round - half, round / seconds(BAR), S);
          // Taken off, it springs round to the side, away from this gear and from the one across the link, one ticker after another.
          const off = settings.turning === now - swung < i * RIPPLE;
          if (calm) m.away = +off;
          else {
            m.swing += ((+off - m.away) * 420 - m.swing * 24) * step;
            m.away += m.swing * step;
          }
          // It does so as well for the bars the gear sits out, and quickly when they are changed.
          const out = g.held ? 0 : aside(g, turns + half / round, train.swing, 0.25 / seconds(BAR));
          m.out += Math.max(-25 * step, Math.min(25 * step, out - m.out));
          const away = Math.max(m.away, m.out);
          const to = dirOf(mark.L, m);
          const across = m.by ? fract(dirOf(mark.L, motion(m.by)) - to) : 0;
          const clearOf = (across < 0.501 ? across - 1 : across) * SIDE;
          tickers.push({ ...PLAIN, x: mark.L.x, y: mark.L.y, r: long, pointer: to - (flick / (2 * Math.PI)) * (1 - away) + clearOf * away, there: mark.there, unit: S, style: 7, fine: 0, light: dim });
        }
        if (m.float < 0.001) return looks.push(look);
        // Lifted, it is drawn over everything, and its shadow breathes as it hovers; its axle stays on the bench.
        floats.push({ ...look, style: 3, float: m.float * (calm ? 1 : 1 - 0.08 * Math.sin(now * 1.7 + i * 1.9)) });
        looks.push({ ...look, x: m.x, y: m.y, r: m.r, unit: S, style: 2, ring: 0, bigger: 0, smaller: 0, light: dim });
      });
      if (ghosted)
        looks.push({ ...PLAIN, kind: chooserHover ? KINDS.indexOf(chooserHover) : 0, x: next.x, y: next.y, r: next.r * S, turn: turns, teeth: chooserHover ? FRESH[chooserHover].size : 8, there: ghosted.there, hand: ghosted.hand, unit: S, style: 4, fine: FINE[next.size] });
      // Teeth that snapped off fly a little way and fade.
      const fallen: ChipLook[] = [];
      for (let i = chips.length - 1; i >= 0; i--) {
        const c = chips[i];
        const age = now - c.born;
        if (age > 0.7) {
          chips.splice(i, 1);
          continue;
        }
        if (!calm) {
          c.vy += 900 * c.unit * step;
          c.x += c.vx * step;
          c.y += c.vy * step;
          c.angle += c.spin * step;
        }
        fallen.push({ x: c.x, y: c.y, angle: c.angle, unit: c.unit * (1 - 0.25 * age), kind: c.kind, there: 1 - smooth((age - 0.3) / 0.4) });
      }
      drawnLinks = wheels;
      // Changing sounds, the stage turns from one to the other.
      const mine = KITS.indexOf(settings.kit);
      if (look[mine] < 1) {
        const k = calm ? 1 : Math.min(1, dt / 0.6);
        look.forEach((w, i) => (look[i] = i === mine ? Math.min(1, w + k) : Math.max(0, w - k)));
        scene.look(look);
        if (look[mine] === 1) for (const paint of paints) paint();
      }
      scene.draw(dt, train.swing, dusk, looks, floats, fallen, wheels, tickers);

      const { scale } = even.frame();
      signsEl.classList.toggle('dusk', benched);
      addButton.hidden = benched || train.gears.length >= MOST;
      const up = train.gears.find((g) => g.held);
      for (const [g, sign] of signs) {
        const m = motion(g);
        const d = drawn(g);
        // In its hub, wherever it is drawn.
        const { x, y } = even.shown(d.x, d.y);
        const half = boss(d.r, d.u) * scale;
        const [left, top] = [x - half, y - half];
        // While another is lifted, a press on this one's name is one off that, and it does not show over it.
        sign.el.inert = !!up && up !== g;
        const over = up && up !== g ? drawn(up) : undefined;
        const mid = over && even.shown(over.x, over.y);
        sign.el.classList.toggle('under', !!mid && Math.hypot(mid.x - x, mid.y - y) < (over!.r + 14 * over!.u) * scale + half);
        sign.el.style.translate = `${left.toFixed(1)}px ${top.toFixed(1)}px`;
        sign.el.style.setProperty('--hub', `${(2 * half).toFixed(1)}px`);
        // Its × is on its rim, up to the right, while a hand is on it.
        const out = half + Math.max((d.r - 49 * d.u) * scale, half + 11) * Math.SQRT1_2;
        sign.off.style.translate = `${out.toFixed(1)}px ${(2 * half - out).toFixed(1)}px`;
        sign.el.classList.toggle('near', g.held || (!hands.size && !chosen && (hover?.gear === g || signed?.gear === g)));
        sign.el.classList.toggle('off', !gains[g.kind + 2]);
        sign.el.classList.toggle('held', g.held);
        // A stopped gear, once it has come to rest, has its four beats numbered round it, inside its rim.
        const numbered = g.held && !(m.park && now < m.park.end);
        sign.el.classList.toggle('numbered', numbered);
        if (numbered)
          sign.beats.forEach((b, i) => {
            const a = angleOf(4, i, m.turn, 0) * 2 * Math.PI;
            // On the web, clear of the hub and of the teeth.
            const r = Math.max(d.r - 66 * d.u, (boss(d.r, d.u) + d.r - 49 * d.u) / 2);
            const p = even.shown(d.x + Math.sin(a) * r, d.y - Math.cos(a) * r);
            b.style.translate = `${(p.x - left).toFixed(1)}px ${(p.y - top).toFixed(1)}px`;
          });
      }
      const a = even.shown(next.x, next.y);
      const size = 2 * next.r * S * scale;
      addButton.style.translate = `${(a.x - size / 2).toFixed(1)}px ${(a.y - size / 2).toFixed(1)}px`;
      addButton.style.width = addButton.style.height = `${size.toFixed(1)}px`;
      // Its name goes over it where the tabs would hide it.
      addButton.classList.toggle('low', a.y + size / 2 + 40 > even.shown(0, AREA.y + AREA.h + 24).y);
      if (chosen?.gear) placeChooser();
    },
    readout(now) {
      const text = say(now);
      readoutEl.classList.toggle('coach', text !== '' && text === coach());
      return text;
    },
    letGo() {
      hands.clear();
      hover = hoverAt = undefined;
      showCursor();
    },
    stop() {
      this.keys.silence();
      this.letGo();
      engage(false);
      synth.send({ type: 'panic' });
      choose(undefined);
      showCursor();
    },
    keep: (film) => ({
      kind: settings.kind,
      kit: settings.kit,
      turning: settings.turning,
      gears: train.gears.map((g) => ({
        kind: KINDS[g.kind], teeth: SIZES[g.size], snapped: [...g.snapped], ...(g.step ? { step: g.step } : {}), ...(g.bars ? { bars: g.bars } : {}), ...(g.held ? { stopped: true } : {}),
        // Its cell in the honeycomb.
        ...(g.cell ? { cell: [...g.cell] } : {}),
      })),
      parts: parts.filter((p) => p.mute || p.solo).map((p) => ({ kind: KINDS[p.slot], mute: p.mute, solo: p.solo })),
      // Where in the bar it was, which only matters for going on from this very moment.
      ...(film && { origin: train.origin }),
    }),
    open(kept) {
      const { kind, kit, turning, gears: saved, parts: mix, origin } = obj(kept);
      this.letGo();
      empty();
      settings.kind = KINDS.find((k) => k === kind) ?? DEFAULTS.kind;
      settings.kit = KITS.find((k) => k === kit) ?? DEFAULTS.kit;
      settings.turning = turning !== false;
      if (typeof origin === 'number') train.origin = num(origin, -1e9, 1e9);
      /** Gears were once kept with six rings, of these teeth, and the one their pick was on. */
      const RINGS = [16, 12, 8, 6, 4, 3];
      const mixOf = (k: Kind, m: { mute?: unknown; solo?: unknown }) => {
        const p = parts[KINDS.indexOf(k)];
        if (m.solo === true) [p.solo, p.mute] = [true, false];
        else if (m.mute === true && !p.solo) p.mute = true;
      };
      // Where they stood once, and their places among eight, mean nothing now: only their order, what they are and their teeth.
      for (const s of list(saved, MOST)) {
        const at = KINDS.find((k) => k === s.kind) ?? 'kick';
        const teeth = typeof s.teeth === 'number' ? s.teeth : RINGS[count(s.ring, 0, RINGS.length - 1)];
        const size = Math.max(0, SIZES.indexOf(teeth));
        const cuts = Array.isArray(s.snapped) ? s.snapped : [];
        const cut = SIZES.map((n, i) => {
          const v = typeof s.teeth === 'number' ? cuts[i] : cuts[RINGS.indexOf(n)];
          return typeof v === 'number' && v >= 0 ? count(v, 0, 2 ** n - 1) : i === size ? 0 : -1;
        });
        const [low, high] = steps(at, bass, keys);
        const g = train.add(KINDS.indexOf(at), SIZES[size], 0, beatNow(), count(s.step, low, high, 0))!;
        g.snapped = cut;
        g.bars = count(s.bars, 0, 2, 0);
        // Only whole numbers mean anything here; what is no use for other reasons is laid out as if it were not there.
        if (Array.isArray(s.cell) && s.cell.length === 2 && s.cell.every(Number.isInteger)) g.cell = s.cell as unknown as Cell;
        // One is up at a time.
        if (s.stopped === true) g.held = !train.gears.some((o) => o.held);
        mixOf(at, s);
      }
      for (const p of list(mix, KINDS.length)) {
        const k = KINDS.find((k) => k === p.kind);
        if (k) mixOf(k, p);
      }
      train.skip(beatNow());
      settle();
      for (const g of train.gears) if (g.held) Object.assign(motion(g), { turn: Math.round(turnsNow()), still: 1, float: 1 });
      syncButtons();
      show();
    },
  };
}

