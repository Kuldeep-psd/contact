import { list, num, obj, whole as count } from '../arrangement';
import { film } from '../asked';
import { calm, narrow } from '../device';
import type { Program, Shell } from '../program';
import { Scope, TRAIL_COLOURS } from '../scope';
import { load, save } from '../settings';
import { even, STAGE, view } from '../stage';
import { SOURCES } from '../synth/instrument';
import { Timeline, type Kept } from '../timeline';
import { Tuning } from '../tuning';
import { layout, SEAT, type Layout } from './box';
import { KINDS, SOUNDS, type GearsEvent, type Kind } from './events';
import { boss, detentGap, lifted, partAt, turned, type Spot } from './float';
import { chord, columns, degree, numeral, PERC, sounds, steps, title } from './notes';
import { Scene, type ChipLook, type GearLook } from './scene';
import { DEFAULTS, GROUPS, STORE } from './settings';
import { snapped, START } from './start';
import { angleOf, BAR, count as counted, MOST, place, SIZE_NAMES, SIZES, slotAt, teethOf, Train, weight, whole, type Gear } from './train';

const canvas = document.querySelector<HTMLCanvasElement>('#gears canvas')!;
const signsEl = document.getElementById('wheels')!;
const chooserEl = document.getElementById('gear-chooser')!;
const motor = document.getElementById('motor')!;

/** What a hand has hold of. `down` is where it came down in the window. */
type Hand = { down: { x: number; y: number }; moved: boolean } & (
  | { has: 'nothing' }
  | { has: 'teeth'; there: boolean; last: string }
  | { has: 'edge'; gear: Gear; from: number; size: number; pin: { x: number; y: number }; hold: { k: number; rows: number; x: number; y: number } }
  /** Turning a dial: the step it was on, the detents turned since, as a fraction, and the hand's last angle round it and height. */
  | { has: 'dial'; gear: Gear; from: number; acc: number; angle?: number; y: number; turned: boolean }
);
type Under = { gear: Gear } & ({ part: 'tooth'; k: number } | { part: 'edge' } | { part: 'body' } | { part: 'dial' });

/** The size things are drawn at: the wide stage's, or the phone's. The box may draw them smaller still, to fit. */
const U = narrow ? 0.36 : 1;
/** A gear's radius to the tips of its teeth, by its place in SIZES, before U. */
const RADII = [96, 108, 120, 136, 152, 172, 192];
/** As in the shaders, before U: how deep a tooth is, its half width at the root, and half the striker's hammer. */
const DEPTH = 32;
const ROOT_W = 16;
const HEAD = 12;
/** The empty arbor's ghost gear: the smallest there is. */
const ARBOR = RADII[0];
/** How many fine teeth a gear of each size has round its rim, about one every ten units, in fours so that the worm's thread turns evenly. */
const FINE = RADII.map((r) => 4 * Math.round((2 * Math.PI * (r - DEPTH - 5)) / 40));
/** How far a hand pulls a gear's edge for each size, the same for every step. */
const STEP = 34;
/** Where the gearbox may stand: clear of the name and buttons at the top, and the tabs at the bottom. */
const AREA = narrow ? { x: 6, y: 66, w: 378, h: 600 } : { x: 56, y: 92, w: 1808, h: 900 };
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
/** Seconds a stopped gear takes to lift off its arbor, and to come back down onto it. */
const RISE = 0.35;
const LAND = 0.25;
/** Pixels a hand moves up or down for each detent of a dial. */
const NOTCH = 14;
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const inset = (r: { x: number; y: number; w: number; h: number }, by: number) => ({ x: r.x + by, y: r.y + by, w: r.w - 2 * by, h: r.h - 2 * by });
const smooth = (x: number) => clamp(x) * clamp(x) * (3 - 2 * clamp(x));
const colour = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
const TINTS = TRAIL_COLOURS.map(colour);
/** What each of the engine's sounds is called, in the Sound panel. */
const SOUND_NAMES = ['Kick', 'Snare', 'Hat', 'Clap', 'Rim', 'Shaker', '808', 'Keys', ''];
/** What a kind is called. */
const KIND_NAMES: Record<Kind, string> = { kick: 'Kick', snare: 'Snare', hat: 'Hat', perc: 'Perc', bass: '808', keys: 'Keys' };
/** Teeth a new gear has, by what it is: four on the floor, a backbeat, eighths, a triplet shuffle, a bass on the beat, a chord on one and three. */
const FRESH: Record<Kind, { size: number; teeth?: number[] }> = {
  kick: { size: 4 }, snare: { size: 4, teeth: [1, 3] }, hat: { size: 8 }, perc: { size: 6 }, bass: { size: 4 }, keys: { size: 2 },
};
/** The same drums the General MIDI map puts on these notes, for a pad or a keyboard while a drum is chosen. */
const PADS: Record<number, [Kind, number]> = {
  35: ['kick', 0.3], 36: ['kick', 0.5], 37: ['perc', 0.5], 38: ['snare', 0.5], 39: ['perc', 0.16], 40: ['snare', 0.65], 42: ['hat', 0.5], 44: ['hat', 0.4], 46: ['hat', 0.5], 70: ['perc', 0.84], 82: ['perc', 0.9],
};
/** A resize cursor for each way out from the axle. */
const RESIZE = ['ns', 'nesw', 'ew', 'nwse'];

/** One part in the Sound panel: every gear of a kind plays through it. `slot` is the kind's place in KINDS. */
type Part = Kept;

/** How a gear moves on the screen, apart from what it plays. */
interface Motion {
  /** Where it stands as drawn, which glides to where the box puts it; its radius as drawn, which springs to its size, and how fast it is moving. */
  x: number;
  y: number;
  r: number;
  rv: number;
  /** How far round it was last drawn. */
  turn: number;
  /** Coasting to a stop, from one turn to another, between two moments. */
  park?: { from: number; to: number; begin: number; end: number };
  /** Started again: spinning on from where it stood to where the drive has got to, between two moments. */
  catchUp?: { from: number; begin: number; end: number };
  /** How far its striker is lifted off, and how far it looks stopped. */
  lift: number;
  /** A tooth growing back, and when it began to. */
  grow: number;
  grew: number;
  /** The tooth a hand last snapped off or put back, and when, which shines a moment. */
  changed: number;
  changedAt: number;
  /** When it was put on, for a little fall into place. */
  born: number;
  /** How far it is lifted off its arbor, 0 to 1, and its way up or down between two moments; when it last came down. */
  float: number;
  fly?: { from: number; to: number; begin: number; end: number };
  landed: number;
  /** Where it is drawn, lifted or not, and how big its parts are then. */
  at?: Spot;
  /** Where its dial's pointer is drawn, as detents from the lowest, and how fast it is moving. */
  dial: number;
  dialV: number;
}
/** A tooth that has snapped off and is falling. */
interface Chip { x: number; y: number; vx: number; vy: number; angle: number; spin: number; kind: number; born: number; unit: number }

/** A gearbox of gears that turn once a bar. Every tooth that passes the striker plays; snap teeth off to write a groove, and size a gear to change its beat. */
export function gears(shell: Shell): Program {
  const { synth, tempo, clock } = shell;
  const settings = load(STORE, DEFAULTS);
  /** What has been done once, so the readout need not teach it again. Kept apart from the settings, which files and resets replace. */
  const learned = load(`${STORE}-taught`, { bits: 0 });
  const learn = (bit: number) => {
    if (learned.bits & bit) return;
    learned.bits |= bit;
    save(`${STORE}-taught`, learned);
  };
  const scene = new Scene(canvas, U);
  const train = new Train();
  const hands = new Map<number, Hand>();
  const motions = new Map<Gear, Motion>();
  const motion = (g: Gear) => {
    let m = motions.get(g);
    if (!m) {
      const dial = g.step - steps(kindOf(g), bass, keys)[0];
      motions.set(g, (m = { x: arbor.x, y: arbor.y, r: RADII[g.size] * S * 0.6, rv: 0, turn: 0, lift: 0, grow: -1, grew: 0, changed: -1, changedAt: 0, born: clock(), float: 0, landed: -Infinity, dial, dialV: 0 }));
    }
    return m;
  };
  /** Where a gear is drawn, and how big its parts are: lifted off the box while it is stopped. */
  const drawn = (g: Gear): Spot => {
    const m = motion(g);
    return m.at ?? { x: m.x, y: m.y, r: m.r, u: S };
  };
  const chips: Chip[] = [];
  const parts: Part[] = KINDS.map((_, slot) => ({ slot, start: 0, beats: BAR, mute: false, solo: false }));

  /** The box as drawn, which glides to where it is laid out: how much smaller everything is, the case, its rows and the empty arbor. */
  let S = U;
  let shown: Layout | undefined;
  const arbor = { x: STAGE.width / 2, y: STAGE.height / 2, there: 1 };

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
  const voice = (g: Gear) => sounds(kindOf(g), g.step, bass, keys);
  /** What a gear is called: its kind, and a letter if there are others of its kind (a number would read as part of "808"). */
  const label = (g: Gear) => {
    const same = train.gears.filter((o) => o.kind === g.kind);
    return same.length > 1 ? `${KIND_NAMES[kindOf(g)]} ${'ABCDEFGHIJKLMNOP'[same.indexOf(g)]}` : KIND_NAMES[kindOf(g)];
  };
  /** Its note or chord, or which perc it is. With note names hidden, how far from the root the 808 is, or which chord of the scale. */
  const noteOf = (g: Gear) => {
    const kind = kindOf(g);
    if (kind === 'perc') return PERC[g.step]?.toLowerCase() ?? '';
    if (kind !== 'bass' && kind !== 'keys') return '';
    if (settings.names === 'all') return title(kind, g.step, bass, keys, true).slice(title(kind, g.step, bass, keys, false).length + 1);
    return kind === 'bass' ? degree(bass.note(bass.size + g.step).pitch - bass.note(bass.size).pitch) : `chord ${numeral(g.step)}`;
  };
  /** Where its dial is set, in words: "808 on the fifth", "808 up an octave", "Keys on chord IV", "Perc is a clap". */
  const setAt = (g: Gear) => {
    const v = noteOf(g);
    if (kindOf(g) === 'perc') return `${label(g)} is a ${v}`;
    return `${label(g)} ${/^(up|down) /.test(v) ? v : settings.names === 'all' || v.startsWith('chord') ? `on ${v}` : `on the ${v}`}`;
  };
  /** What its dial changes. */
  const dialWhat = (g: Gear) => ({ bass: 'note', keys: 'chord', perc: 'sound' })[kindOf(g) as 'bass'] ?? '';
  /** Its name, with its note if note names are shown. */
  const named = (g: Gear) => (settings.names === 'all' && stepped(g) && kindOf(g) !== 'perc' ? `${label(g)} ${noteOf(g)}` : label(g));
  /** As it is called in the middle of a sentence. */
  const called = (g: Gear) => label(g).replace(/^[A-Z][a-z]/, (c) => c.toLowerCase());
  const sized = (g: Gear) => `${teethOf(g)} teeth · ${SIZE_NAMES[teethOf(g)]}`;
  /** Left and right in the room, a little, by where it is in the box. */
  const pan = (g: Gear) => 0.5 + (motion(g).x / STAGE.width - 0.5) * 0.6;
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
  function send(sound: number, pitch: number, vel: number, length: number, x: number, source = 0, beat?: number) {
    const time = beat === undefined || !synth.running ? 0 : tempo.timeAt(beat);
    made[++ids % made.length] = sound;
    const e: GearsEvent = { type: 'hit', id: ids, time, sound, pitch, vel, length, x, source };
    if (!early()) synth.send(e);
    return ids;
  }
  /** A tooth meets the striker. Every gear of a kind plays through that kind's part. */
  function strike(g: Gear, k: number, beat: number) {
    const vel = weight(teethOf(g), k);
    for (const { sound, pitch } of voice(g)) send(sound, pitch, vel, seconds(train.gap(g, k)), pan(g), g.kind + 2, beat);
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
  /** Where the drive stood when it was stopped. */
  let stopped = 0;
  const turnsNow = () => train.turns(settings.turning ? beatHeard() : stopped);
  function run(until: number) {
    if (settings.turning) train.due(tempo.beatAt(until), strike);
  }
  /** Whether a gear stands still: stopped, or started a moment ago and not yet heard. */
  const parked = (g: Gear) => g.held || beatHeard() < g.back;

  // ---- The parts, and the names under the gears ----

  /** Who gets through: those soloed if there are any, otherwise those not muted. You always do. */
  const gains = Array<number>(SOURCES).fill(1);
  const signs = new Map<Gear, { el: HTMLElement; name: HTMLButtonElement; off: HTMLButtonElement; dial: HTMLElement; beats: HTMLElement[] }>();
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
      const name = label(g);
      sign.name.textContent = name;
      sign.name.title = sign.name.ariaLabel = `${name}: change it to another kind of gear`;
      sign.el.dataset.kind = kindOf(g);
      sign.off.title = sign.off.ariaLabel = `Take the ${called(g)} off`;
      // The dial in its hub, for the keyboard.
      sign.dial.hidden = !stepped(g);
      if (stepped(g)) {
        const [low, high] = steps(kindOf(g), bass, keys);
        sign.dial.ariaLabel = `${name} ${dialWhat(g)}`;
        for (const [k, v] of [['min', low], ['max', high], ['now', g.step], ['text', noteOf(g)]]) sign.dial.setAttribute(`aria-value${k}`, String(v));
      }
    });
    signsEl.append(arborButton);
    arborButton.hidden = train.gears.length >= MOST;
    scope.show(there, null, gains, (p) => KIND_NAMES[KINDS[p.slot]]);
  }
  function makeSign(g: Gear) {
    const button = (className: string, text: string) => Object.assign(document.createElement('button'), { type: 'button', className, textContent: text });
    const el = Object.assign(document.createElement('div'), { className: 'sign' });
    const name = button('name', '');
    const off = button('take', '×');
    el.append(name, off);
    name.onclick = () => choose({ gear: g });
    off.onclick = () => takeOff(g);
    for (const [b, what] of [[name, 'name'], [off, 'off']] as const) {
      b.onpointerenter = () => {
        signed = { gear: g, what };
        told.till = 0;
      };
      b.onpointerleave = () => signed?.gear === g && (signed = undefined);
    }
    // Over the gear's hub, its dial for the keyboard: the arrow keys turn it. The hand passes through it to the gear.
    const dial = Object.assign(document.createElement('span'), { className: 'dial', tabIndex: 0 });
    dial.setAttribute('role', 'slider');
    dial.onkeydown = (e) => {
      const [low, high] = steps(kindOf(g), bass, keys);
      const by = ({ ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 } as Record<string, number>)[e.key];
      const to = e.key === 'Home' ? low : e.key === 'End' ? high : by === undefined ? undefined : turned(g.step, by, low, high);
      if (to === undefined) return;
      e.preventDefault();
      e.stopPropagation();
      setStep(g, to);
    };
    el.append(dial);
    // The four beats, numbered round a stopped gear, so that its teeth read in order.
    const beats = [1, 2, 3, 4].map((b) => Object.assign(document.createElement('span'), { className: 'beat', textContent: String(b), ariaHidden: 'true' }));
    el.append(...beats);
    const sign = { el, name, off, dial, beats };
    signs.set(g, sign);
    return sign;
  }
  let wheeled = 0;
  /** Turns the dial of an 808, keys or Perc to a step: up or down the scale, or to another sound. It clicks into place and plays once, so what was chosen is heard. */
  function setStep(g: Gear, to: number) {
    const [low, high] = steps(kindOf(g), bass, keys);
    to = turned(to, 0, low, high);
    if (to === g.step) return;
    g.step = to;
    redo(g.kind);
    tick(g, 1);
    for (const { sound, pitch } of voice(g)) send(sound, pitch, 0.6, seconds(0.5), pan(g));
    prefer(kindOf(g));
    show();
    tell(setAt(g));
    shell.touched();
  }
  function takeOff(g: Gear) {
    for (const [id, h] of hands) if ((h.has === 'edge' || h.has === 'dial') && h.gear === g) hands.delete(id);
    if (chosen?.gear === g) choose(undefined);
    tell(`${label(g)} taken off`);
    train.remove(g);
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

  /** The chooser, open for a gear to put on the empty arbor or for one to become another kind; and the kind pointed at in it. */
  let chosen: { gear?: Gear } | undefined;
  let chooserHover: Kind | undefined;
  const arborButton = Object.assign(document.createElement('button'), { type: 'button', className: 'arbor', title: 'Add a gear' });
  arborButton.ariaLabel = 'Add a gear';
  arborButton.ariaHasPopup = 'menu';
  arborButton.append(Object.assign(document.createElement('span'), { textContent: 'Add gear', ariaHidden: 'true' }));
  let arborHover = false;
  arborButton.onpointerenter = () => {
    arborHover = true;
    told.till = 0;
  };
  arborButton.onpointerleave = () => (arborHover = false);
  arborButton.onclick = () => choose(chosen && !chosen.gear ? undefined : {});
  const choices = new Map<Kind, HTMLButtonElement>();
  tune();
  for (const kind of KINDS) {
    const [low, high] = steps(kind, bass, keys);
    const { size, teeth } = FRESH[kind];
    const b = Object.assign(document.createElement('button'), { type: 'button' });
    b.setAttribute('role', 'menuitem');
    const look: GearLook = {
      x: STAGE.width * 0.42, y: STAGE.height * 0.34, r: 120, kind: KINDS.indexOf(kind), turn: 0, teeth: SIZES[SIZES.indexOf(Math.min(size, 8))], bend: 0, there: 1,
      cut: teeth ? snapped(teeth, size) : 0, over: -1, ring: 0, hand: 0, colour: TINTS[KINDS.indexOf(kind)], flash: 0, struck: -1, grow: -1, age: 0, unit: 1,
      style: 1, lift: 0, changed: -1, since: 0, held: 0, bigger: 0, smaller: 0, shaft: 0, fine: FINE[2], collar: 0, light: 1,
      float: 0, dial: high > low ? high - low + 1 : 0, pointer: -low, knob: 0,
    };
    b.append(Object.assign(document.createElement('img'), { src: scene.picture(look, 160), alt: '' }), Object.assign(document.createElement('span'), { textContent: KIND_NAMES[kind] }));
    b.onpointerenter = () => (chooserHover = kind);
    b.onpointerleave = () => chooserHover === kind && (chooserHover = undefined);
    b.onclick = () => {
      const target = chosen?.gear;
      choose(undefined);
      if (target) become(target, kind);
      else put(kind);
      shell.touched();
    };
    choices.set(kind, b);
    chooserEl.append(b);
  }
  /** Opens the chooser, for the empty arbor or for a gear, or closes it. */
  function choose(what: { gear?: Gear } | undefined) {
    chosen = what;
    chooserHover = undefined;
    chooserEl.hidden = !what;
    arborButton.ariaExpanded = String(!!what && !what.gear);
    if (what) {
      const kind = what.gear && kindOf(what.gear);
      for (const [k, b] of choices) b.ariaCurrent = k === kind ? 'true' : null;
      chooserEl.ariaLabel = what.gear ? `Change the ${called(what.gear)} to` : 'Gears to put on';
      placeChooser();
      // From the keyboard, the first choice takes the keys.
      if (document.activeElement === arborButton || (what.gear && signs.get(what.gear)?.name === document.activeElement)) choices.get(kind ?? 'kick')!.focus();
    }
  }
  function placeChooser() {
    if (!chosen) return;
    const g = chosen.gear;
    const m = g && drawn(g);
    const box = chooserEl.parentElement!.getBoundingClientRect();
    // For the empty arbor, beside the case if there is room, clear of every gear.
    const edge = shown && even.shown(shown.box.x + shown.box.w, arbor.y);
    const beside = !g && !!edge && box.width - edge.x >= 230;
    chooserEl.classList.toggle('beside', beside);
    const [w, h] = [chooserEl.offsetWidth, chooserEl.offsetHeight];
    if (beside) {
      const y = Math.max(8, Math.min(box.height - h - 8, edge.y - h / 2));
      chooserEl.style.translate = `${(edge.x + 14).toFixed(1)}px ${y.toFixed(1)}px`;
      chooserEl.style.transformOrigin = `0px ${(edge.y - y).toFixed(0)}px`;
      return;
    }
    const at = even.shown(m ? m.x : arbor.x, m ? m.y + m.r + 34 * m.u : arbor.y - ARBOR * S - 8 * S);
    const x = Math.max(8, Math.min(box.width - w - 8, at.x - w / 2));
    // Above the empty arbor, below a gear's name; whichever way there is room.
    let y = g ? at.y : at.y - h;
    if (y + h > box.height - 8) y = even.shown(0, (m ? m.y - m.r : arbor.y) - 12 * S).y - h;
    if (y < 8) y = g ? 8 : even.shown(0, arbor.y + ARBOR * S + 8 * S).y;
    chooserEl.style.translate = `${x.toFixed(1)}px ${y.toFixed(1)}px`;
    chooserEl.style.transformOrigin = `${(at.x - x).toFixed(0)}px ${g ? 0 : h}px`;
  }
  /** Puts a new gear of a kind on the empty arbor. It comes in at once, in time. */
  function put(kind: Kind) {
    const { size, teeth } = FRESH[kind];
    const g = train.add(KINDS.indexOf(kind), size, teeth ? snapped(teeth, size) : 0, beatNow(), 0, beatNow());
    if (!g) return;
    const m = motion(g);
    Object.assign(m, { x: arbor.x, y: arbor.y, r: RADII[g.size] * S * (calm ? 1 : 0.5), turn: turnsNow() - 0.25 });
    if (!calm) m.catchUp = { from: m.turn, begin: clock(), end: clock() + 0.4 };
    learn(LEARN.add);
    prefer(kind);
    show();
    tell(`${KIND_NAMES[kind]} put on`);
  }
  /** Makes a gear another kind, keeping its teeth. */
  function become(g: Gear, kind: Kind) {
    const was = g.kind;
    if (was === KINDS.indexOf(kind)) return;
    g.kind = KINDS.indexOf(kind);
    g.step = 0;
    redo(was);
    redo(g.kind);
    prefer(kind);
    show();
    tell(`Now a ${KIND_NAMES[kind].toLowerCase()} · ${sized(g)}`);
  }

  // ---- Stopping a gear ----

  /**
   * Stops a gear: its striker swings up off it, it lifts off its arbor towards you, to be worked on, and it coasts on round
   * to its first tooth, at the top, and is silent.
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
   * Starts it again: it plays from the next tooth at once, settles back down onto its arbor, the striker drops back, and it
   * spins on as it lands to where the drive has got to.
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

  // ---- Hands ----

  let hover: Under | undefined;
  let hoverAt: { x: number; y: number } | undefined;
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
   * changes the tooth nearest, and its hub and its striker start it. The 808's, the keys' and Perc's hub is a dial. Just
   * outside its teeth is its edge, to size it by. How near that is, is how near it looks.
   */
  function under(x: number, y: number, touch: boolean): Under | undefined {
    const near = NEAR[touch ? 'touch' : 'mouse'] / even.frame().scale;
    const part = (g: Gear): Under | undefined => {
      const at = partAt(drawn(g), x, y, near, g.held, stepped(g));
      return at === 'tooth' ? { gear: g, part: at, k: toothAt(g, x, y) } : at && { gear: g, part: at };
    };
    // Those lifted off are over everything in the box.
    for (const g of train.gears) if (motion(g).float > 0.01) {
      const at = part(g);
      if (at) return at;
    }
    for (const g of train.gears) {
      const { x: gx, y: gy, r: R } = motion(g);
      const [dx, dy] = [x - gx, y - gy];
      // The striker and its post, above the teeth where it sits, are part of it.
      if (dy < -R - 2 * S && dy > -R - 76 * S && dx > -70 * S && dx < (g.held ? 60 : 16) * S) return { gear: g, part: 'body' };
      const at = motion(g).float > 0.01 ? undefined : part(g);
      if (at) return at;
    }
    return undefined;
  }
  /** What a hand that is not pressing is over. Called as it moves and as the gears turn under it. */
  function point() {
    hover = hands.size || finger || !hoverAt ? undefined : under(hoverAt.x, hoverAt.y, false);
  }
  function showCursor() {
    const h = [...hands.values()].at(-1);
    let cursor = 'plate';
    if (h) cursor = h.has === 'edge' ? resizeAt(h.gear) : h.has === 'teeth' ? 'tooth' : h.has === 'dial' ? 'turning' : 'plate';
    else if (hover) cursor = hover.part === 'edge' ? resizeAt(hover.gear) : hover.part === 'dial' && hover.gear.held ? 'dial' : 'tooth';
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
    if (train.preview(g, k)) for (const { sound, pitch } of voice(g)) send(sound, pitch, weight(teethOf(g), k), seconds(Math.min(1, train.gap(g, k))), pan(g));
    learn(LEARN.snap);
    tell(`${named(g)} on ${counted(teethOf(g), k)} · ${there ? 'put back' : 'snapped off'}`);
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
  function power(on: boolean) {
    if (on === settings.turning) return;
    settings.turning = on;
    if (on) train.restart(stopped, beatNow());
    else {
      stopped = beatNow();
      KINDS.forEach((_, i) => synth.send({ type: 'cancel', source: i + 2 }));
    }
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
    if (!at) hands.set(e.pointerId, { ...base, has: 'nothing' });
    else {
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
        // While it is sized, the box keeps its scale and its rows, and the gear its place on its shaft.
        const hold = { k: shown?.k ?? 1, rows: shown?.rows.length ?? 1, x: m.x, y: m.y + (RADII[g.size] - SEAT) * S };
        hands.set(e.pointerId, { ...base, has: 'edge', gear: g, from: Math.hypot(x - d.x, y - d.y), size: g.size, pin: { x: d.x, y: d.y }, hold });
        tell(`${named(g)} · ${sized(g)}`);
      } else if (at.part === 'dial' && g.held) {
        // A stopped gear's dial is taken hold of to be turned. Let go without turning it, it was a click, which starts the gear.
        const d = drawn(g);
        const far = Math.hypot(x - d.x, y - d.y) > boss(d.r, d.u, true) * 0.5;
        hands.set(e.pointerId, { ...base, has: 'dial', gear: g, from: g.step, acc: 0, angle: far ? Math.atan2(x - d.x, -(y - d.y)) / (2 * Math.PI) : undefined, y, turned: false });
      } else {
        // Clicked, it stops so that its teeth can be changed; clicked again, it starts.
        if (g.held) {
          release(g);
          tell(`${named(g)} started`);
        } else {
          halt(g);
          tell(`${named(g)} stopped · ${finger ? 'tap' : 'click'} its teeth to change the beat`);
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
    } else if (h.has === 'dial') {
      // Round it, the dial turns as a knob does, with the hand; near its middle, up turns it up and down down.
      const g = h.gear;
      const d = drawn(g);
      const [low, high] = steps(kindOf(g), bass, keys);
      if (Math.hypot(x - d.x, y - d.y) > boss(d.r, d.u, true) * 0.5) {
        const a = Math.atan2(x - d.x, -(y - d.y)) / (2 * Math.PI);
        if (h.angle !== undefined) h.acc += (a - h.angle - Math.round(a - h.angle)) / detentGap(high - low + 1);
        h.angle = a;
      } else {
        h.acc += (h.y - y) / (NOTCH / even.frame().scale);
        h.angle = undefined;
      }
      h.y = y;
      // Turned past an end, it stays there, and comes back at once.
      h.acc = Math.max(low - h.from - 0.5, Math.min(high - h.from + 0.5, h.acc));
      const to = turned(h.from, h.acc, low, high);
      if (to !== g.step) {
        setStep(g, to);
        h.turned = true;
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
        tell(`${named(g)} · ${sized(g)}`);
      }
    }
    showCursor();
  };
  const lift = (e: PointerEvent) => {
    const h = hands.get(e.pointerId);
    if (!h) return;
    hands.delete(e.pointerId);
    if (h.has === 'dial' && !h.turned && !h.moved) {
      release(h.gear);
      tell(`${named(h.gear)} started`);
    }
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
  // A wheel over any gear's dial turns it, stopped or turning.
  canvas.onwheel = (e) => {
    const { x, y } = even.at(e);
    const at = under(x, y, false);
    if (at?.part !== 'dial') return;
    e.preventDefault();
    // A trackpad sends many small ones: a step for each notch's worth.
    wheeled += e.deltaY;
    if (Math.abs(wheeled) < 40) return;
    setStep(at.gear, at.gear.step + (wheeled < 0 ? 1 : -1));
    wheeled = 0;
  };
  // A press anywhere else closes the chooser too. One on the gears is theirs to take, and does only that.
  document.addEventListener('pointerdown', (e) => {
    const on = e.target as Node;
    if (chosen && on !== canvas && !chooserEl.contains(on) && !signsEl.contains(on)) choose(undefined);
  }, true);
  // Escape closes the chooser before it stops everything; Enter starts every stopped gear.
  addEventListener('keydown', (e) => {
    if (canvas.closest('main')!.hidden || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Escape' && chosen) {
      e.stopImmediatePropagation();
      const back = chosen.gear ? signs.get(chosen.gear)?.name : arborButton;
      const focus = chooserEl.contains(document.activeElement);
      choose(undefined);
      if (focus) back?.focus();
    } else if (e.key === 'Enter' && !(e.target as HTMLElement).matches('button, input, select, textarea') && train.gears.some((g) => g.held)) {
      e.preventDefault();
      for (const g of train.gears) release(g);
      tell('Started');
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
  /** A drum played from the keys, tuned by `at`, 0..1 from low to high: Perc is a clap, a rim or a shaker by it. */
  const drumAt = (kind: Kind, at: number) => {
    const third = Math.min(2, Math.floor(at * 3));
    return kind === 'perc' ? sounds('perc', third, bass, keys).map((s) => ({ ...s, pitch: (at * 3 - third - 0.5) * 4 })) : sounds(kind, 0, bass, keys).map((s) => ({ ...s, pitch: (at - 0.5) * 6 }));
  };
  /** Plays sounds at once, held until the key comes up: an 808 or a chord fades then, and a hat closes. */
  function play(key: string, all: { sound: number; pitch: number }[], vel: number, at: number) {
    const ids = all.map(({ sound, pitch }) => send(sound, pitch, vel, 30, at));
    held.set(key, { ids, pitch: all[0].pitch, sound: all[0].sound });
  }
  const note = (kind: 'bass' | 'keys', pitch: number) => [{ sound: SOUNDS.indexOf(kind), pitch }];

  const syncButtons = () => {
    motor.setAttribute('aria-pressed', String(settings.turning));
    shell.renamed();
  };
  motor.onclick = () => power(!settings.turning);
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
    stopped = beat;
    for (const s of START) train.add(KINDS.indexOf(s.kind), s.size, snapped(s.teeth, s.size), beat);
    settle();
    show();
  };

  // ---- Laying out the box ----

  /** Where the box lays everything out now: its gears in order, and the empty arbor at the end if there is room for another. */
  function arrange() {
    const radii = train.gears.map((g) => RADII[g.size]);
    if (radii.length < MOST) radii.push(ARBOR);
    const h = [...hands.values()].find((h) => h.has === 'edge');
    return layout(radii, AREA, U, h?.has === 'edge' ? { ...h.hold, i: train.gears.indexOf(h.gear) } : undefined);
  }
  /** Puts everything where it is laid out at once, as on opening. */
  function settle() {
    const l = arrange();
    shown = l;
    S = U * l.k;
    train.gears.forEach((g, i) => {
      const m = motion(g);
      Object.assign(m, { x: l.at[i].x, y: l.at[i].y, r: RADII[g.size] * S, rv: 0, born: -Infinity });
    });
    const last = l.at[train.gears.length];
    if (last) Object.assign(arbor, { x: last.x, y: last.y });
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
          dial: stepped(g) ? boss(d.r, d.u, true) * scale : 0, step: g.step, teeth: teethOf(g), cut: g.snapped[g.size], held: g.held, turn: m.turn, swing: train.swing, kind: KINDS[g.kind],
        };
      }),
    });

  // ---- Drawing ----

  let lastClock = clock();
  /** The striker, pushed aside by the tooth coming and ringing after the one gone, and how brightly that one shines. */
  function struck(g: Gear, turn: number, r: number) {
    const n = teethOf(g);
    let [since, next, k] = [1, 1, -1];
    for (let i = 0; i < n; i++) {
      if (!whole(g, i)) continue;
      const p = place(n, i, train.swing);
      const s = (((turn - p) % 1) + 1) % 1;
      if (s < since) [since, k] = [s, i];
      next = Math.min(next, (((p - turn) % 1) + 1) % 1);
    }
    if (k < 0 || !settings.turning || parked(g)) return { bend: 0, flash: 0, k: -1 };
    // The hammer rests between teeth: one coming shoves it aside until it slips past, which is the hit.
    const contact = (ROOT_W * 0.95 + HEAD) * S;
    const ahead = next * 2 * Math.PI * (r - DEPTH * S);
    const push = ahead < contact ? contact - ahead : 0;
    const t = seconds(since * BAR);
    const w = weight(n, k);
    const ring = contact * 0.85 * w * Math.exp(-t * 14) * Math.cos(t * 58);
    return { bend: calm ? 0 : push + ring, flash: Math.exp(-t * 6) * w, k };
  }

  // ---- The readout ----

  const readoutEl = document.getElementById('readout')!;
  /** With nothing in hand: the next thing to learn, until each has been done once. */
  function coach() {
    if (film || !document.body.classList.contains('awake') || document.body.classList.contains('fresh')) return '';
    const press = finger ? 'Tap' : 'Click';
    if (!train.gears.length) return `${press} the empty arbor to add a gear`;
    if (!(learned.bits & LEARN.stop)) return `${press} a gear to stop it and change its teeth`;
    if (!(learned.bits & LEARN.snap)) return train.gears.some((g) => g.held) ? `${press} a tooth to snap it off, or a stump to put it back` : `${press} a gear to stop it and change its teeth`;
    if (!(learned.bits & LEARN.size)) return 'Drag the ring round a gear to change its rhythm';
    if (!(learned.bits & LEARN.add)) return `${press} the empty arbor at the end to add a gear`;
    return '';
  }
  /** What the hand would do, or is doing, in words. */
  function say(now: number) {
    if (now < told.till) return told.text;
    const key = [...held.values()].at(-1);
    if (key) return key.sound === SOUNDS.indexOf('bass') || key.sound === SOUNDS.indexOf('keys') ? keys.spell(key.pitch) : SOUND_NAMES[key.sound];
    const h = [...hands.values()].at(-1);
    if (h?.has === 'dial') return setAt(h.gear);
    if (h?.has === 'edge') return `${named(h.gear)} · ${sized(h.gear)} · out for more, in for fewer`;
    if (h?.has === 'teeth') return h.there ? 'Putting teeth back' : 'Snapping teeth off';
    if (chosen) {
      const g = chosen.gear;
      if (chooserHover) return g ? `Make the ${called(g)} a ${KIND_NAMES[chooserHover].toLowerCase()}` : `Put on a ${KIND_NAMES[chooserHover].toLowerCase()}`;
      return g ? `What the ${called(g)} becomes` : 'Choose a gear to put on';
    }
    if (arborHover) return train.gears.length ? 'Add a gear' : 'Add a gear: it plays from the next bar';
    if (signed) {
      const g = signed.gear;
      if (signed.what === 'off') return `Take the ${called(g)} off`;
      return `${named(g)} · click to make it another kind`;
    }
    if (!hover || !hoverAt) {
      const still = train.gears.filter((g) => g.held);
      const press = finger ? 'tap' : 'click';
      if (still.length > 1) return `${still.length} gears stopped · ${press} a gear's middle to start it`;
      return still.length ? `${named(still[0])} stopped · ${press} its middle to start it` : coach();
    }
    const g = hover.gear;
    const name = named(g);
    if (hover.part === 'edge') return `${name} · ${sized(g)} · drag out or in to change its rhythm`;
    if (hover.part === 'dial')
      return g.held ? `${setAt(g)} · turn the dial to change its ${dialWhat(g)}, or ${finger ? 'tap' : 'click'} it to start the ${called(g)}` : `${finger ? 'Tap' : 'Click'} to stop the ${called(g)} · scroll on its dial to change its ${dialWhat(g)}`;
    if (hover.part === 'tooth') return `${name} on ${counted(teethOf(g), hover.k)} · ${finger ? 'tap' : 'click'} to ${whole(g, hover.k) ? 'snap it off' : 'put it back'}`;
    const press = finger ? 'tap' : 'click';
    if (g.held) return `${name} stopped · ${press} here to start it`;
    if (parked(g)) return `${name} started · ${press} to stop it again`;
    return `${press[0].toUpperCase()}${press.slice(1)} to stop the ${called(g)} and edit its teeth`;
  }

  return {
    settings, defaults: DEFAULTS, store: STORE, groups: GROUPS, scope, settles: 1,
    changed(which) {
      if (!which || ['key', 'scale', 'temperament'].includes(which)) tune();
      pushSound();
      // Every tooth still to come may now fall elsewhere, or sound otherwise.
      if (!which || ['key', 'scale', 'temperament', 'swing', 'bpm', 'a4'].includes(which)) KINDS.forEach((_, i) => redo(i));
      show();
      syncButtons();
    },
    hint() {
      const text = (press: string) => `Each tooth that passes the striker plays. ${press} a gear to stop it and change its teeth. Drag the ring round it to change its rhythm.`;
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
      // While a drum is chosen, the rows are kick, snare, hat and perc, tuned from left to right. Otherwise the 808's notes, or a chord on each step of the scale.
      place(key, col, row, vel) {
        const { kind } = settings;
        if (drum(kind)) {
          const at = clamp((col + shiftBy.col + 0.5) / 12);
          return play(key, drumAt(KINDS[Math.min(3, row + shiftBy.row)], at), vel, at);
        }
        const tuning = kind === 'bass' ? bass : keys;
        const i = Math.max(0, col + shiftBy.col + (row + shiftBy.row) * tuning.size);
        const at = clamp(((i % columns(tuning)) + 0.5) / columns(tuning));
        play(key, kind === 'bass' ? note('bass', tuning.note(i).pitch) : chord(keys, i).flatMap((p) => note('keys', p)), vel, at);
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
      // The box glides to where it lays everything out, and grows or shrinks with what is in it.
      const l = arrange();
      const glide = calm ? 1 : 1 - Math.exp(-step * 11);
      const was = shown ?? l;
      const towards = (a: number, b: number) => a + (b - a) * glide;
      shown = {
        k: towards(was.k, l.k),
        at: l.at,
        box: { x: towards(was.box.x, l.box.x), y: towards(was.box.y, l.box.y), w: towards(was.box.w, l.box.w), h: towards(was.box.h, l.box.h) },
        rows: l.rows.map((r, i) => (was.rows.length === l.rows.length ? { ...r, y: towards(was.rows[i].y, r.y) } : r)),
      };
      S = U * shown.k;
      const last = l.at[train.gears.length];
      if (last) Object.assign(arbor, { x: towards(arbor.x, last.x), y: towards(arbor.y, last.y) });
      const looks: GearLook[] = [];
      const floats: GearLook[] = [];
      const seen = (g: Gear) => (gains[g.kind + 2] ? 1 : 0.4) * (pointed !== undefined && pointed !== g.kind ? 0.55 : 1) * (signed && signed.gear !== g ? 0.8 : 1);
      // While a gear is stopped, it is lifted off the box into the light, and the rest a little dimmer.
      const benched = train.gears.some((g) => g.held);
      train.gears.forEach((g, i) => {
        const m = motion(g);
        m.x = towards(m.x, l.at[i].x);
        m.y = towards(m.y, l.at[i].y);
        // Stopped, it stands still, its first tooth under the striker. Started again, it spins quickly on, forwards, to where
        // the drive has got to. Otherwise the drive turns it.
        const c = m.catchUp;
        if (g.held || (m.park && now < m.park.end)) {
          const p = m.park;
          if (p) m.turn = p.from + (p.to - p.from) * (1 - (1 - clamp((now - p.begin) / Math.max(1e-3, p.end - p.begin))) ** 3);
        } else if (c && now < c.end) {
          const ahead = c.from + ((((turns - c.from) % 1) + 1) % 1);
          m.turn = c.from + (ahead - c.from) * (1 - (1 - clamp((now - c.begin) / (c.end - c.begin))) ** 3);
        } else {
          m.turn = turns;
          m.catchUp = undefined;
        }
        if (!parked(g) && m.park && now >= m.park.end) m.park = undefined;
        m.lift += ((g.held ? 1 : 0) - m.lift) * (calm ? 1 : 1 - Math.exp(-step * 12));
        // Its size springs to the next one, just past it and back.
        const R = RADII[g.size] * S;
        if (calm) m.r = R;
        else {
          m.rv += ((R - m.r) * 520 - m.rv * 26) * step;
          m.r += m.rv * step;
        }
        // Up, it eases out a touch past where it hangs and back; down, it falls, faster as it goes.
        const f = m.fly;
        if (f) {
          const t = clamp((now - f.begin) / Math.max(1e-3, f.end - f.begin));
          m.float = f.from + (f.to - f.from) * (f.to > f.from ? 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2 : t * t);
          if (t >= 1) [m.float, m.fly] = [f.to, undefined];
        }
      });
      // Where each is drawn: those stopped lifted off, hovering a little; one just down settles.
      const spots = lifted(train.gears.map((g) => ({ x: motion(g).x, y: motion(g).y, r: motion(g).r, u: S })), train.gears.map((g) => motion(g).float), inset(shown.box, 14 * S));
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
      // The gears turn on under a hand that keeps still.
      point();
      showCursor();
      train.gears.forEach((g, i) => {
        const m = motion(g);
        const d = drawn(g);
        const h = [...hands.values()].find((h) => (h.has === 'edge' || h.has === 'dial') && h.gear === g);
        const on = !hands.size && !chosen && hover?.gear === g ? hover : undefined;
        const hit = struck(g, m.turn, m.r);
        const age = now - m.grew;
        if (m.grow >= 0 && age > 0.4) m.grow = -1;
        // A hand on it shows a faint collar round it, where to take hold to size it; near its edge, or pulling it, the collar
        // brightens, with the sizes either side of it.
        const sizing = h?.has === 'edge' || on?.part === 'edge';
        const ghost = (i: number) => (sizing && i >= 0 && i < RADII.length ? RADII[i] * d.u : 0);
        const collar = sizing ? 1 : on ? 0.4 : 0;
        // Its dial's pointer springs to where it is set, a little way towards a hand turning it, and clicks over to the next.
        const [low, high] = steps(kindOf(g), bass, keys);
        const turning = h?.has === 'dial' ? h : undefined;
        const set = g.step - low + (turning ? 0.3 * Math.max(-0.5, Math.min(0.5, turning.acc - (g.step - turning.from))) : 0);
        if (calm) m.dial = set;
        for (let t = step; t > 0 && !calm; t -= 1 / 120) {
          const dt = Math.min(t, 1 / 120);
          m.dialV += ((set - m.dial) * 900 - m.dialV * 36) * dt;
          m.dial += m.dialV * dt;
        }
        const look: GearLook = {
          x: d.x, y: d.y, r: d.r, kind: g.kind, turn: m.turn, teeth: teethOf(g), bend: hit.bend, there: seen(g) * smooth((now - m.born) / 0.25 + 0.2),
          cut: g.snapped[g.size], over: on?.part === 'tooth' ? on.k : -1, ring: collar ? d.r + 12 * d.u : 0, hand: h ? 2 : on || signed?.gear === g || chosen?.gear === g ? 1 : 0, colour: TINTS[g.kind],
          flash: calm ? 0 : hit.flash, struck: hit.k, grow: m.grow, age, unit: d.u, style: 0, lift: m.lift,
          changed: now - m.changedAt < 0.6 ? m.changed : -1, since: now - m.changedAt, held: m.lift, bigger: ghost(g.size + 1), smaller: ghost(g.size - 1),
          shaft: d.r - SEAT * d.u, fine: FINE[g.size], collar, light: benched ? (g.held ? 1.15 : 0.78) : 1,
          float: 0, dial: high > low ? high - low + 1 : 0, pointer: m.dial, knob: turning ? 2 : on?.part === 'dial' ? 1 : 0,
        };
        if (m.float < 0.001) return looks.push(look);
        // Lifted, it is drawn over everything, and its shadow breathes as it hovers; its arbor and striker stay in the box.
        floats.push({ ...look, style: 3, float: m.float * (calm ? 1 : 1 - 0.08 * Math.sin(now * 1.7 + i * 1.9)) });
        looks.push({ ...look, x: m.x, y: m.y, r: m.r, unit: S, style: 2, ring: 0, bigger: 0, smaller: 0, shaft: m.r - SEAT * S, dial: 0, light: 0.9 });
      });
      if (train.gears.length < MOST)
        looks.push({
          x: arbor.x, y: arbor.y, r: ARBOR * S, kind: 0, turn: 0, teeth: 8, bend: 0, there: 1, cut: 0, over: -1, ring: 0, hand: chosen && !chosen.gear ? 2 : arborHover ? 1 : 0,
          colour: [0, 0, 0], flash: 0, struck: -1, grow: -1, age: 0, unit: S, style: 4, lift: 0, changed: -1, since: 0, held: 0, bigger: 0, smaller: 0,
          shaft: 0, fine: FINE[0], collar: 0, light: 1, float: 0, dial: 0, pointer: 0, knob: 0,
        });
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
      const rows = shown.rows;
      scene.draw(dt, train.swing, looks, floats, fallen, { box: shown.box, rows: rows.map((r) => r.y), bridges: rows.slice(1).map((r, i) => (rows[i].bottom + r.top) / 2), turn: turns, k: shown.k });

      const { scale } = even.frame();
      for (const [g, sign] of signs) {
        const m = motion(g);
        const d = drawn(g);
        // Under the shaft, all of a row's names on one line; under a gear lifted off, under it.
        const { x, y } = even.shown(d.x, d.y + d.r + 12 * d.u);
        const [left, top] = [x - sign.el.offsetWidth / 2, y];
        sign.el.style.translate = `${left.toFixed(1)}px ${top.toFixed(1)}px`;
        sign.el.classList.toggle('off', !gains[g.kind + 2]);
        sign.el.classList.toggle('held', g.held);
        // A stopped gear, once it has come to rest, has its four beats numbered round it, inside its rim.
        const numbered = g.held && !(m.park && now < m.park.end);
        sign.el.classList.toggle('numbered', numbered);
        if (numbered)
          sign.beats.forEach((b, i) => {
            const a = angleOf(4, i, m.turn, 0) * 2 * Math.PI;
            // On the web, clear of the hub and of the teeth.
            const r = Math.max(d.r - 66 * d.u, (boss(d.r, d.u, stepped(g)) + d.r - 49 * d.u) / 2);
            const p = even.shown(d.x + Math.sin(a) * r, d.y - Math.cos(a) * r);
            b.style.translate = `${(p.x - left).toFixed(1)}px ${(p.y - top).toFixed(1)}px`;
          });
        if (stepped(g)) {
          const c = even.shown(d.x, d.y);
          const size = 2 * boss(d.r, d.u, true) * scale;
          sign.dial.style.translate = `${(c.x - left - size / 2).toFixed(1)}px ${(c.y - top - size / 2).toFixed(1)}px`;
          sign.dial.style.width = sign.dial.style.height = `${size.toFixed(1)}px`;
        }
      }
      const a = even.shown(arbor.x, arbor.y);
      const size = ARBOR * 2 * S * scale;
      arborButton.style.translate = `${(a.x - size / 2).toFixed(1)}px ${(a.y - size / 2).toFixed(1)}px`;
      arborButton.style.width = arborButton.style.height = `${size.toFixed(1)}px`;
      placeChooser();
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
      power(false);
      synth.send({ type: 'panic' });
      choose(undefined);
      showCursor();
    },
    keep: (film) => ({
      kind: settings.kind,
      turning: settings.turning,
      gears: train.gears.map((g) => ({ kind: KINDS[g.kind], teeth: SIZES[g.size], snapped: [...g.snapped], ...(g.step ? { step: g.step } : {}), ...(g.held ? { stopped: true } : {}) })),
      parts: parts.filter((p) => p.mute || p.solo).map((p) => ({ kind: KINDS[p.slot], mute: p.mute, solo: p.solo })),
      // Where in the bar it was, which only matters for going on from this very moment.
      ...(film && { origin: train.origin, stopped }),
    }),
    open(kept) {
      const { kind, turning, gears: saved, parts: mix, origin, stopped: was } = obj(kept);
      this.letGo();
      empty();
      settings.kind = KINDS.find((k) => k === kind) ?? DEFAULTS.kind;
      settings.turning = turning !== false;
      if (typeof origin === 'number') train.origin = num(origin, -1e9, 1e9);
      stopped = num(was, -1e9, 1e9, beatNow());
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
        if (s.stopped === true) g.held = true;
        mixOf(at, s);
      }
      for (const p of list(mix, KINDS.length)) {
        const k = KINDS.find((k) => k === p.kind);
        if (k) mixOf(k, p);
      }
      train.skip(beatNow());
      settle();
      for (const g of train.gears) if (g.held) Object.assign(motion(g), { turn: Math.round(turnsNow()), lift: 1, float: 1 });
      syncButtons();
      show();
    },
  };
}

