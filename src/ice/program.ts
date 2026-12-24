import { list, mixed, num, obj, phase, short, slotted, whole } from '../arrangement';
import { calm, narrow } from '../device';
import type { Program, Shell } from '../program';
import { Scope, TRAIL_COLOURS } from '../scope';
import { load, save } from '../settings';
import { even, STAGE } from '../stage';
import { SOURCES } from '../synth/instrument';
import { Timeline } from '../timeline';
import { Tuning } from '../tuning';
import { SHEETS, VOICES, type IceEvent } from './events';
import { BAR, Parts, push, type Gesture, type Part } from './parts';
import { Pond } from './pond';
import { Scene, type Ring, type Touch } from './scene';
import { DEFAULTS, GROUPS, STORE } from './settings';
import { HANDS } from './shaders';

const canvas = document.querySelector<HTMLCanvasElement>('#ice canvas')!;
const labels = document.querySelector<HTMLElement>('#ice .names')!;

/** A wave going out from a sheet. Every other sheet it reaches sounds once, and sends nothing on, so it always dies out. */
interface Wave {
  x: number;
  y: number;
  /** On the audio clock. */
  born: number;
  force: number;
  /** Whether a kept part sent it. Those keep time, so that where the sheets lie is a rhythm. */
  kept: boolean;
  /** Who it has yet to reach. */
  left: Set<number>;
  /** Who sounds when it does. The rest only rock. */
  loud: Set<number>;
  /** When it was cut short. */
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
  /** The beat it last sent a wave. */
  sent: number;
  /** Whether it has pushed anything or gone anywhere. */
  gone: boolean;
  /** What it has played since it landed, or since it last rested a sheet to silence, and whether to keep that. */
  took?: Gesture;
  keep: boolean;
}

/** Seconds a hand must rest before it starts to close the note under it, or to quiet everything from the water. */
const REST = 0.22;
/** Beats a wave lasts, at most. */
const LIFE = 9;
/** Answers to what is kept, in a bar of sixteen places: enough for a rhythm, with room in it. */
const ANSWERS = 10;
/** How much a key that has been let go closes its note. */
const LIFTED = 0.5;
const clamp = (x: number) => Math.max(0, Math.min(1, x));

/** Sheets of ice on still water. A tap rings one, rubbing makes it sing, and its waves set off the others. */
export function ice(shell: Shell): Program {
  const { synth, tempo, clock } = shell;
  const settings = load(STORE, DEFAULTS);
  const scene = new Scene(canvas);
  const pond = new Pond(STAGE.width, STAGE.height, 66, STAGE.height - (narrow ? 84 : 46));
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
  const parts = new Parts(tempo);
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
  const scope = new Scope<Part>(synth, timeline, {
    layers: ['Body', 'Shimmer', 'Touch', 'Room'],
    values: (s) => [`${Math.round(s.body)} Hz`, `${s.ring.toFixed(1)} s`, `${Math.round(s.rub * 100)}%`, `${s.reverb.toFixed(1)} s`],
    other: 'Waves', kept: 'Part',
    wave: '#8fc4c6', whole: '#f0c795', panel: '#071a20', grid: '#14313a', bars: '#234a54', faint: '#7fa3a8', text: '#e2f0ef',
  });

  // ---- Waves ----

  /** How far a wave goes in a beat: a quarter of the stage, the long way. */
  const pace = () => Math.max(pond.width, pond.height) / 4;
  /** How strong it still is after this many beats. */
  const fade = (beats: number) => 0.8 * Math.exp(-0.6 * beats);

  /** Cuts short waves still on their way: those your hands sent, or all of them. */
  function hush(all = false) {
    for (const w of waves)
      if (w.ended === undefined && (all || !w.kept)) {
        w.ended = synth.time;
        w.left.clear();
      }
    synth.send(all ? { type: 'calm' } : { type: 'calm', hand: true });
  }
  function spread(i: number, force: number, born: number, kept = false) {
    const { x, y } = pond.floes[i];
    const away = (j: number) => Math.hypot(pond.floes[j].x - x, pond.floes[j].y - y);
    const others = [...pond.floes.keys()].filter((j) => j !== i).sort((a, b) => away(a) - away(b));
    // The waves of a bar share its answers, each with those nearest to it.
    const bar = parts.list.reduce((n, p) => n + (+sends(p) * p.calls.length * BAR) / p.beats, 0);
    const loud = new Set(kept ? others.slice(0, Math.max(2, Math.round(ANSWERS / Math.max(1, bar)))) : others);
    waves.push({ x, y, born, force, kept, left: new Set(others), loud });
  }

  /** A sheet becomes yours: it opens, and what was on its way to it is dropped. */
  function take(i: number) {
    close(i, 0);
    synth.send({ type: 'calm', voice: i });
  }
  /** A hand strikes a sheet. */
  function strike(i: number, vel: number, out: number, x: number, y: number) {
    if (early()) return;
    take(i);
    send({ type: 'tap', voice: i, vel, bright: out ** 1.5 });
    pond.press(i, x, y, 2.4 * vel);
    // Fast playing is heard by itself, and the last note is the one that is answered.
    hush();
    spread(i, vel, synth.time);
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

  /** Sixteenths that already have an answer to a kept wave, and the beat each sheet last answered one. */
  const taken = new Set<number>();
  const answered = new Float64Array(SHEETS).fill(-Infinity);

  /** Plays what is kept, and the answers to the waves that arrive before `until`. */
  function arrive(until: number) {
    const hushed = quieting();
    const free = (i: number) => !hushed && !touched(i);
    parts.tick(synth.time, until, {
      hit(part, { i, vel, bright }, beat) {
        if (!gains[part.slot + 2] || !free(i)) return;
        const at = tempo.timeAt(beat);
        close(i, 0);
        send({ type: 'tap', voice: i, vel: vel * 0.85, bright, source: part.slot + 2, at });
        const { x, y } = pond.floes[i];
        dips.push({ at, i, x, y: y + 20, force: vel });
      },
      rub(part, { i, speed, bright }, beat) {
        if (!gains[part.slot + 2] || !free(i)) return;
        close(i, 0);
        send({ type: 'rub', voice: i, speed: speed * 0.9, bright, source: part.slot + 2, at: tempo.timeAt(beat) });
      },
      call(part, { i, force }, beat) {
        if (sends(part) && free(i)) spread(i, force, tempo.timeAt(beat), true);
      },
    });
    for (const [key, { press, timbre = 0.4 }] of pressed) if (press) send({ type: 'rub', voice: keys.get(key)!, speed: press, bright: timbre });

    const now = tempo.beatAt(synth.time);
    for (const slot of taken) if (slot < now * 4 - 1) taken.delete(slot);
    waves = waves.filter((w) => now - tempo.beatAt(w.born) < LIFE);
    // The more is kept, the softer each answer, so that a full pond is no louder than one sheet and its echoes.
    const share = 1 / Math.sqrt(1 + 0.4 * Math.max(0, parts.list.filter(sends).length - 1));
    for (const w of waves)
      for (const i of w.left) {
        const f = pond.floes[i];
        const beats = Math.max(0.12, (Math.hypot(f.x - w.x, f.y - w.y) - f.r * 0.5) / pace());
        const born = tempo.beatAt(w.born);
        let slot = Math.max(Math.round((born + beats) * 4), Math.floor(born * 4) + 1);
        // Two at once would be a chord; the second waits for the next sixteenth.
        if (w.kept && taken.has(slot)) slot++;
        const beat = w.kept ? slot / 4 : born + beats;
        const at = tempo.timeAt(beat);
        if (at >= until) continue;
        w.left.delete(i);
        // Missed while another program played, or when the tempo jumped. A bunch of late ones is worse than none.
        if (at < synth.time - 0.05) continue;
        if (w.kept) {
          // However many waves there are, there is one answer a sixteenth, and no sheet stutters.
          if (w.loud.has(i) && (taken.has(slot) || beat - answered[i] < 1)) continue;
        }
        const vel = w.force * fade(beats) * settings.answer * 1.5 * share * (0.85 + 0.3 * Math.random());
        if (vel < 0.03) continue;
        dips.push({ at, i, x: w.x, y: w.y, force: 0.4 + vel });
        if (!w.loud.has(i) || !gains[1] || !free(i) || resting(i)) continue;
        if (w.kept) {
          taken.add(slot);
          answered[i] = beat;
        }
        // Close by it is a tap; far off, only a swell.
        send({ type: 'tap', voice: i, vel: Math.min(0.7, vel), bright: 0.2, soft: beats > 1.1 || vel < 0.2, source: 1, at, hand: !w.kept });
        if (closed[i]) close(i, 0);
      }
  }

  // ---- What is kept ----

  const waveTrack = { mute: false, solo: false };
  /** Who gets through: those soloed if there are any, otherwise those not muted. You always do. */
  const gains = Array<number>(SOURCES).fill(1);
  /** Waves heard alone still need whoever sends them. */
  const sends = (p: Part) => !!gains[p.slot + 2] || (waveTrack.solo && !p.mute);
  const soloed = () => waveTrack.solo || parts.list.some((p) => p.solo);
  function mix() {
    const was = [...gains];
    const soloing = soloed();
    gains[1] = +(soloing ? waveTrack.solo : !waveTrack.mute);
    for (const p of parts.list) {
      gains[p.slot + 2] = +(soloing ? p.solo : !p.mute);
      if (was[p.slot + 2] && !gains[p.slot + 2]) settle(p);
    }
    if (was[1] && !gains[1]) synth.send({ type: 'calm', source: 1 });
    scope.show(parts.list, waveTrack, gains);
  }
  /** Lets the sheets of a part fall silent, within about a second. */
  function settle(p: Part) {
    synth.send({ type: 'calm', source: p.slot + 2 });
    const held = [...keys.values(), ...sustained];
    for (const i of parts.sheets(p)) if (!touched(i) && !held.includes(i)) close(i, 1);
  }
  scope.onMix = (what, part) => {
    const track = part ?? waveTrack;
    const on = !track[what];
    track.mute = track.solo = false;
    track[what] = on;
    mix();
  };
  let pointed: Part | undefined;
  scope.onPoint = (part) => (pointed = part);

  const partsEl = document.getElementById('parts')!;
  /** Each part's button, which floats with the sheet it began on. */
  const signs = new Map<Part, HTMLButtonElement>();
  parts.onChange = () => {
    for (const [p, sign] of signs)
      if (!parts.list.includes(p)) {
        sign.remove();
        signs.delete(p);
        if (pointed === p) pointed = undefined;
      }
    for (const p of parts.list) {
      if (signs.has(p)) continue;
      // Whoever had this place may have been muted. Nor is what you have just played cut off because another is soloed.
      gains[p.slot + 2] = +!soloed();
      const sign = Object.assign(document.createElement('button'), { type: 'button', title: `Remove part ${p.slot + 1}`, ariaLabel: `Remove part ${p.slot + 1}` });
      sign.append(String(p.slot + 1), Object.assign(document.createElement('span'), { textContent: '×' }));
      sign.style.setProperty('--trail', TRAIL_COLOURS[p.slot]);
      sign.onclick = () => {
        settle(p);
        parts.remove(p);
      };
      sign.onpointerenter = () => (pointed = p);
      sign.onpointerleave = () => (pointed = undefined);
      signs.set(p, sign);
      partsEl.append(sign);
    }
    mix();
  };

  // ---- Hands ----

  /** Whether a hand resting on open water is keeping everything quiet. */
  const quieting = () => [...hands.values()].some((h) => h.kind === 'water' && !h.gone && clock() - h.from > REST);
  /** A sheet under your hand is yours; what is kept on it waits. */
  const touched = (i: number) => [...hands.values()].some((h) => h.kind === 'ice' && h.on === i);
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
    const { x, y } = even.at(e);
    const now = clock();
    const on = pond.at(x, y);
    // Real pressure only: a mouse reports a constant 0.5.
    const vel = e.pointerType === 'pen' ? 0.25 + 0.75 * e.pressure : 0.62;
    const took = on && { from: tempo.beatAt(synth.time), hits: [{ i: on.i, beat: 0, vel, bright: on.out ** 1.5 }], rubs: [] };
    hands.set(e.pointerId, { kind: on ? 'ice' : 'water', x, y, vx: 0, vy: 0, speed: 0, on: on?.i, out: on?.out ?? 0, from: now, moved: now, sent: tempo.beatAt(synth.time), gone: false, took, keep: settings.keepOn !== e.shiftKey });
    if (on) strike(on.i, vel, on.out, x, y);
    hover = undefined;
    showCursor();
    shell.touched();
  };
  canvas.onpointermove = (e) => {
    const h = hands.get(e.pointerId);
    const { x, y } = even.at(e);
    const now = clock();
    if (!h) {
      hover = e.pointerType === 'touch' ? undefined : pond.at(x, y);
      showCursor();
      return;
    }
    const dt = Math.max(0.004, now - h.moved);
    const [dx, dy] = [x - h.x, y - h.y];
    const far = Math.hypot(dx, dy);
    if (!far) return;
    const ease = 1 - Math.exp(-dt / 0.03);
    h.vx += (dx / dt - h.vx) * ease;
    h.vy += (dy / dt - h.vy) * ease;
    h.x = x;
    h.y = y;
    h.moved = now;
    h.gone ||= Math.hypot(h.vx, h.vy) > 60;
    if (h.kind === 'ice') rub(h);
  };
  const lift = (e: PointerEvent) => {
    const h = hands.get(e.pointerId);
    if (!h) return;
    hands.delete(e.pointerId);
    if (h.kind === 'ice' && h.on !== undefined) close(h.on, 0);
    if (e.type === 'pointerup' && h.keep && h.took && !early()) parts.keep(h.took, synth.time);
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
    if (on && h.on !== on.i) take(on.i);
    h.on = on?.i;
    if (!on) return;
    h.out = on.out;
    h.speed = clamp(Math.hypot(h.vx, h.vy) / 1100) ** 0.62;
    if (h.speed < 0.06) return;
    close(on.i, 0);
    sing(h);
  }
  /** The sheet under a hand sounds, and what was played is noted down. */
  function sing(h: Hand) {
    const { on: i, speed, out: bright } = h;
    if (i === undefined) return;
    send({ type: 'rub', voice: i, speed, bright });
    const beat = tempo.beatAt(synth.time);
    h.took ??= { from: beat, hits: [], rubs: [] };
    // The same waves as when it comes round.
    if (beat - h.sent >= BAR && !early()) {
      h.sent = beat;
      spread(i, push(speed), synth.time);
    }
    const f = pond.floes[i];
    const [dx, dy, c, s] = [(h.x - f.x) / f.r, (h.y - f.y) / f.r, Math.cos(f.turn), Math.sin(f.turn)];
    h.took.rubs.push({ i, beat: beat - h.took.from, speed, bright, x: dx * c + dy * s, y: dy * c - dx * s });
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

  const keepButton = document.getElementById('keep')!;
  const syncButtons = () => {
    keepButton.setAttribute('aria-pressed', String(settings.keepOn));
    shell.renamed();
  };
  keepButton.onclick = () => {
    settings.keepOn = !settings.keepOn;
    save(STORE, settings);
    syncButtons();
  };
  document.getElementById('tidy')!.onclick = () => {
    pond.tidy();
    pushPlaces();
  };

  let written = 0;
  let quieted = false;
  const program: Program = {
    settings, defaults: DEFAULTS, store: STORE, groups: GROUPS, scope, settles: 6,
    changed(which) {
      if (!which || which === 'sheets') {
        if (pond.floes.length !== settings.sheets) {
          hush(true);
          waves = [];
          parts.limit(settings.sheets);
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
    hint() {
      const text = `Rub the ice to make it sing. Tap it to send a wave.${settings.keepOn ? ' What you play stays.' : ''}`;
      return { mouse: text, touch: text };
    },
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
      mix();
    },
    layout: () => scene.resize(),
    play: arrive,
    keys: {
      note: (key, midi, vel) => play(key, tuning.tune(midi), vel),
      place(key, col, row, vel) {
        play(key, tuning.note(Math.max(0, col + shift.col + (row + shift.row) * tuning.size)).pitch, vel);
      },
      shift(cols, rows) {
        shift.col = Math.max(0, Math.min(tuning.size - 1, shift.col + cols));
        shift.row = Math.max(0, Math.min(4, shift.row + rows));
        return { ...shift };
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
      const quiet = quieting();
      if (quiet && !quieted) hush(true);
      quieted = quiet;
      for (const h of hands.values()) {
        const still = now - h.moved;
        if (still > 0.05) {
          const ease = Math.exp(-dt / 0.06);
          h.vx *= ease;
          h.vy *= ease;
          h.speed *= ease;
        } else if (h.kind === 'ice' && h.on !== undefined && h.speed > 0.06) {
          // Moving steadily but between two reports of it.
          sing(h);
        }
        if (h.kind !== 'ice' || h.on === undefined) continue;
        const f = pond.floes[h.on];
        // A hand drags the sheet a little way with it, and leans on it.
        f.vx += h.vx * dt * 0.22;
        f.vy += h.vy * dt * 0.22;
        pond.press(h.on, h.x, h.y, dt * 5);
        if (still <= REST) continue;
        const shut = clamp((still - REST) * 2.5);
        close(h.on, shut);
        // Rested until it is quiet, a sheet gives up what was kept on it, and nothing of this is kept.
        if (shut === 1 && (h.took || parts.on(h.on))) {
          h.took = undefined;
          parts.clear(h.on);
        }
      }
      if (quiet) for (let i = 0; i < VOICES; i++) close(i, 1);

      const pushes = [...hands.values()].filter((h) => h.kind === 'water').map((h) => ({ x: h.x, y: h.y, r: 20, vx: h.vx, vy: h.vy }));
      pond.step(dt, pushes, calm ? 0 : parts.list.length ? 10 : 4);
      dips = dips.filter((d) => {
        if (d.at > heard) return true;
        // Nothing is drawn in a hidden tab; what was missed there stays missed.
        if (heard - d.at < 0.3) pond.press(d.i, d.x, d.y, -1.5 * d.force);
        return false;
      });

      const speed = (pace() * tempo.bpm) / 60;
      const rings: Ring[] = waves.map((w) => {
        // A part's wave is sent off a moment ahead of time.
        const far = Math.max(0, (heard - w.born) * speed);
        const cut = w.ended === undefined ? 1 : Math.exp((w.ended - heard) * 5);
        return { x: w.x, y: w.y, far, force: heard < w.born ? 0 : cut * Math.min(1, w.force * 1.5) * Math.min(1, far / 30) * Math.exp((-0.5 * far) / pace()) };
      });
      rings.sort((a, b) => b.force - a.force);

      const lit = new Float32Array(pond.floes.length);
      const ghosts: Touch[] = [];
      const beat = tempo.beatAt(heard);
      for (const p of parts.list) {
        const on = gains[p.slot + 2];
        for (const i of parts.sheets(p)) lit[i] = p === pointed ? 1 : on ? 0.45 : 0;
        // Where you rubbed is seen again as it is heard again.
        const r = on && !quiet ? parts.hand(p, beat) : undefined;
        if (r && !touched(r.i)) {
          const f = pond.floes[r.i];
          const [c, s] = [Math.cos(f.turn) * f.r, Math.sin(f.turn) * f.r];
          ghosts.push({ x: f.x + r.x * c - r.y * s, y: f.y + r.y * c + r.x * s, ice: true, speed: r.speed });
        }
        const first = pond.floes[(p.hits[0] ?? p.rubs[0]).i];
        const { x, y } = even.shown(first.x, first.y + first.r * 0.85);
        const sign = signs.get(p)!;
        sign.style.translate = `${x.toFixed(1)}px ${(y - 28).toFixed(1)}px`;
        sign.classList.toggle('off', !on);
      }
      for (const h of hands.values()) if (h.on !== undefined) lit[h.on] = 1;
      if (hover) lit[hover.i] = 1;
      const played: Touch[] = [...hands.values()].slice(0, HANDS).filter((h) => h.kind === 'water' || h.on !== undefined).map((h) => ({ x: h.x, y: h.y, ice: h.kind === 'ice', speed: h.speed }));
      scene.draw(dt, now, pond, synth.detail, lit, notes.map((n) => n.tonic), rings, [...played, ...ghosts].slice(0, HANDS));

      if (settings.names !== 'none')
        pond.floes.forEach((f, i) => {
          const { x, y } = even.shown(f.x, f.y);
          marks[i].style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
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
      waveTrack.mute = waveTrack.solo = false;
      parts.empty();
      hush(true);
      waves = [];
      dips = [];
      this.keys.silence();
      showCursor();
    },
    keep: () => ({
      sheets: pond.floes.map(({ x, y, homeX, homeY, turn }) => ({ x: short(x, 1), y: short(y, 1), homeX: short(homeX, 1), homeY: short(homeY, 1), turn: short(turn) })),
      parts: parts.list.map(({ slot, mute, solo, start, beats, hits, rubs }) => ({
        slot, mute, solo, beats, start: phase(start, beats),
        hits: hits.map(({ i, beat, vel, bright }) => ({ i, beat: short(beat), vel: short(vel), bright: short(bright) })),
        rubs: rubs.map(({ i, beat, speed, bright, x, y }) => ({ i, beat: short(beat), speed: short(speed, 3), bright: short(bright, 3), x: short(x, 3), y: short(y, 3) })),
      })),
      waves: { ...waveTrack },
    }),
    open(kept) {
      this.letGo();
      hush(true);
      waves = [];
      dips = [];
      for (const p of parts.list) settle(p);
      parts.empty();
      const { width, height } = pond;
      list(obj(kept).sheets, pond.floes.length).forEach((s, i) => {
        const f = pond.floes[i];
        const [x, y] = [num(s.x, 0, width, f.x), num(s.y, 0, height, f.y)];
        Object.assign(f, { x, y, vx: 0, vy: 0, homeX: num(s.homeX, 0, width, x), homeY: num(s.homeY, 0, height, y), turn: num(s.turn, -1e4, 1e4, f.turn), spin: 0 });
      });
      pushPlaces();
      const on = (i: unknown) => whole(i, 0, pond.floes.length - 1);
      for (const { slot, mute, solo, beats, start, hits, rubs } of slotted(obj(kept).parts)) {
        const loop = whole(num(beats, BAR, 2 * BAR * 4) / BAR, 1, 8) * BAR;
        const part = {
          hits: list(hits, 500).map((h) => ({ i: on(h.i), beat: num(h.beat, 0, loop), vel: num(h.vel, 0, 1), bright: num(h.bright, 0, 1) })),
          rubs: list(rubs, 2000).map((r) => ({ i: on(r.i), beat: num(r.beat, 0, loop), speed: num(r.speed, 0, 1), bright: num(r.bright, 0, 1), x: num(r.x, -2, 2, 0), y: num(r.y, -2, 2, 0) })),
        };
        if (part.hits.length || part.rubs.length) parts.put({ slot, mute, solo, beats: loop, start: num(start, 0, loop), ...part }, synth.time);
      }
      Object.assign(waveTrack, mixed(obj(kept).waves));
      open();
      mix();
    },
  };
  // Opening nothing takes away all that is kept, and leaves the switches as they are.
  document.getElementById('ice-clear')!.onclick = () => program.open({});
  return program;
}
