import { obj } from '../arrangement';
import { calm, narrow } from '../device';
import type { Program, Shell } from '../program';
import { tell } from '../recording';
import { Scope, TRAIL_COLOURS } from '../scope';
import { load } from '../settings';
import { below, even, view } from '../stage';
import { SOURCES } from '../synth/instrument';
import type { Taped } from '../synth/tape';
import { Timeline } from '../timeline';
import { Tuning } from '../tuning';
import { along, DECK, LANES, laneAt, laneY, nearest, reach, run } from './deck';
import type { TapeInside } from './engine';
import type { Asked } from './maker';
import { MADE, own, SAMPLES, type By, type Made, type Sample } from './samples';
import { Scene, type LaneLook } from './scene';
import { DEFAULTS, GROUPS, STORE } from './settings';
import { FIRST, START } from './start';
import { cut, insert, kept, lay, LONGEST, lift, opened, pieceAt, print, sound, splices, tape as loop, type Piece, type Tape } from './tapes';

const canvas = document.querySelector<HTMLCanvasElement>('#tape canvas')!;
const badges = document.getElementById('tapes')!;
const tray = document.getElementById('tray')!;
const micButton = document.getElementById('mic') as HTMLButtonElement;
const picker = document.getElementById('sound-file') as HTMLInputElement;

/** The rate the sound runs at, everywhere. */
const SR = 48000;
/** Pixels a press may wander and still be a tap, and how near counts as on the tape. Fingers need more. */
const TAP = 9;
const NEAR = { mouse: 5, touch: 12 };
/** Seconds a tape stays chosen after it was touched, for a sample or the microphone to go on it. */
const CHOSEN = 8;
/** Longest a sound file can be, in bytes, before it is not even tried. */
const BIGGEST = 6e7;
const colour = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
const wrap = (u: number, beats: number) => ((u % beats) + beats) % beats;
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

/** What a hand is doing. `down` is where it came down in the window, `from` the same on the stage. */
type Hand = { down: { x: number; y: number }; from: { x: number; y: number }; x: number; y: number; moved: boolean; last: { x: number; y: number; t: number } } & (
  | { has: 'ground'; does: 'new' | 'cut'; lane: number; beats: number }
  | { has: 'tape'; tape: Tape; does: 'hold' | 'drag'; speed: number; pace: number }
  | { has: 'piece'; tape: Tape; piece: Piece; index: number }
);

/** Loops of tape that you put sounds on, cut and hold. Each goes round by itself, as long as it is. */
export function tape(shell: Shell): Program {
  const { synth, tempo, clock } = shell;
  const settings = load(STORE, DEFAULTS);
  const scene = new Scene(canvas, TRAIL_COLOURS.map(colour));
  const tapes: Tape[] = [];
  const hands = new Map<number, Hand>();
  /** Every sample there is: those made here, under their names, and those recorded or opened. */
  const samples = new Map<string, Sample>();
  let current: Made = FIRST;
  let tuning: Tuning;
  const tune = () => {
    try {
      tuning = new Tuning(settings);
    } catch {
      Object.assign(settings, { key: DEFAULTS.key, scale: DEFAULTS.scale });
      tuning = new Tuning(settings);
    }
  };

  // ---- Samples ----

  /** What the samples here are made in: when it changes, they are made again. */
  const by = (): By => ({ key: settings.key, scale: settings.scale, temperament: settings.temperament, a4: settings.a4, bpm: settings.bpm });
  const maker = new Worker(new URL('./maker.ts', import.meta.url), { type: 'module' });
  let asked = 0;
  /** What each sample was last asked for in, and the number of that asking, so an answer that is out of date is left. */
  const wanted = new Map<Made, { made: string; id: number }>();
  const ask = (name: Made) => {
    const made = JSON.stringify(by());
    if (wanted.get(name)?.made === made) return;
    wanted.set(name, { made, id: ++asked });
    maker.postMessage({ id: asked, name, by: by(), sr: SR } satisfies Asked);
  };
  maker.onmessage = ({ data: { id, sample } }: MessageEvent<{ id: number; sample: Sample }>) => {
    const name = sample.name as Made;
    if (wanted.get(name)?.id !== id) return;
    samples.set(name, sample);
    for (const t of tapes) if (t.pieces.some((p) => p.sample === name)) refresh(t);
  };
  /** Makes again, in the key and at the tempo there are now, the samples on tapes, and the one to come. */
  let remaking = 0;
  const remake = (soon = 0) => {
    clearTimeout(remaking);
    remaking = window.setTimeout(() => {
      const used = new Set<string>([current, ...tapes.flatMap((t) => t.pieces.map((p) => p.sample))]);
      for (const name of MADE) if (used.has(name)) ask(name as Made);
    }, soon);
  };
  const named = (name: string) => samples.get(name)?.label ?? SAMPLES.find((s) => s.name === name)?.label ?? 'blank tape';
  const known = (name: string) => MADE.includes(name) || samples.has(name);

  // ---- Sound ----

  /** Before the sound has started, only the press that is starting it may play. */
  const early = () => !synth.running && clock() - shell.woken() > 1;
  const opened_ = clock();
  const beatNow = () => tempo.beatAt(synth.running ? synth.time : clock() - opened_);
  /** The beat that comes out of the speakers now, which is what is to be seen. */
  const beatHeard = () => (synth.running ? tempo.beatAt(synth.time - synth.latency) : beatNow());
  let wheel = 0;
  const sendTempo = () => synth.send({ type: 'tempo', beat: tempo.beatAt(synth.time), time: synth.time, bpm: tempo.bpm });
  const pushSound = () => {
    const { age, wow, space, volume, a4, bpm } = settings;
    synth.send({ type: 'params', values: { age, wow, space, volume, bend: wheel + 12 * Math.log2(a4 / 440) } });
    tempo.set(bpm, synth.time);
    sendTempo();
  };
  /** Lag, speed and loudness of each tape, as the engine last said. */
  const motion = (slot: number) => {
    const d = synth.detail;
    return d && d.length >= (slot + 1) * 3 ? { lag: d[slot * 3], speed: d[slot * 3 + 1], level: d[slot * 3 + 2] } : { lag: 0, speed: 1, level: 0 };
  };
  /** Which beat of a tape is at its head. */
  const atHead = (t: Tape, beat = beatHeard()) => wrap(beat - motion(t.slot).lag - t.start, t.beats);
  /** Sends what is on a tape to be played from `at`, and prints it. */
  function refresh(t: Tape, at = 0) {
    const data = sound(t, samples, settings.bpm, SR);
    scene.print(t.slot, print(data, t.beats));
    if (!early()) synth.send({ type: 'tape', source: t.slot + 2, data, beats: t.beats, start: t.start, at: at || synth.time });
  }
  /** Lifts or lets go of a tape: 0 stops it, near 1 drags it, null lets it go. */
  const hold = (t: Tape, speed: number | null) => synth.send({ type: 'hand', source: t.slot + 2, speed });

  const timeline = new Timeline(tempo, (pitch) => tuning.describe(pitch).name);
  const scope = new Scope<Tape>(synth, timeline, {
    layers: ['Tapes', 'Keys', 'Hiss', 'Room'],
    values: (s) => {
      const { running, held, keys, hiss, reverb } = s as unknown as TapeInside;
      return [running ? `${running} going round${held ? `, ${held} held` : ''}` : 'none', keys ? `${keys} ringing` : 'silent', hiss > -120 ? `${Math.round(hiss)} dB` : 'none', `${reverb.toFixed(1)} s`];
    },
    other: '', kept: 'Tape',
    wave: '#c98a4e', whole: '#f0c99a', panel: '#17110d', grid: '#2c221b', bars: '#5a4232', faint: '#b39c87', text: '#f4e9dd',
  });

  // ---- What is kept ----

  const gains = Array<number>(SOURCES).fill(1);
  const signs = new Map<Tape, HTMLButtonElement>();
  let pointed: Tape | undefined;
  function show() {
    const soloing = tapes.some((t) => t.solo);
    for (const t of tapes) {
      gains[t.slot + 2] = +(soloing ? t.solo : !t.mute);
      synth.send({ type: 'level', source: t.slot + 2, level: gains[t.slot + 2] });
    }
    for (const [t, sign] of signs)
      if (!tapes.includes(t)) {
        sign.remove();
        signs.delete(t);
        if (pointed === t) pointed = undefined;
      }
    for (const t of tapes) {
      if (signs.has(t)) continue;
      const sign = Object.assign(document.createElement('button'), { type: 'button', title: `Take tape ${t.slot + 1} off`, ariaLabel: `Take tape ${t.slot + 1} off` });
      sign.append(String(t.slot + 1), Object.assign(document.createElement('span'), { textContent: '×' }));
      sign.style.setProperty('--trail', TRAIL_COLOURS[t.slot]);
      sign.onclick = () => takeOff(t);
      sign.onpointerenter = () => (pointed = t);
      sign.onpointerleave = () => (pointed = undefined);
      signs.set(t, sign);
      badges.append(sign);
    }
    scope.show(tapes, null, gains);
  }
  function takeOff(t: Tape) {
    const at = tapes.indexOf(t);
    if (at < 0) return;
    tapes.splice(at, 1);
    synth.send({ type: 'erase', source: t.slot + 2 });
    scene.print(t.slot, new Float32Array(0));
    if (chosen?.tape === t) chosen = undefined;
    for (const [id, h] of hands) if (h.has !== 'ground' && h.tape === t) hands.delete(id);
    if (mic?.onto === t) mic.onto = undefined;
    show();
  }
  scope.onMix = (what, t) => {
    if (!t) return;
    const on = !t[what];
    t.mute = t.solo = false;
    t[what] = on;
    show();
  };
  scope.onPoint = (t) => (pointed = t);

  /** The lane a new loop goes in: the free one nearest a height, or, with none free, that of the oldest loop. */
  const laneFor = (y: number) => {
    const free = Array.from({ length: LANES }, (_, i) => i).filter((i) => !tapes.some((t) => t.slot === i));
    if (!free.length) return tapes[0].slot;
    const want = laneAt(y);
    return free.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a));
  };
  /** A new loop with a sample on it, which comes in on the next beat, in step with the bar. */
  function make(lane: number, beats: number, sample: string) {
    const old = tapes.find((t) => t.slot === lane);
    if (old) takeOff(old);
    // Before the sound runs, its clock is where it will start from: a loop made by the press that starts it plays at once.
    const beat = synth.running ? beatNow() : tempo.beatAt(synth.time);
    const t = loop(lane, beats, sample, Math.floor(beat / 4) * 4);
    tapes.push(t);
    if (MADE.includes(sample) && !samples.has(sample)) ask(sample as Made);
    refresh(t, synth.running ? tempo.timeAt(Math.ceil(beat + 0.05)) : 0);
    choose(t, 0);
    show();
    return t;
  }

  // ---- Hands ----

  /** The tape chosen, and its piece: what a sample or the microphone goes on. */
  let chosen: { tape: Tape; index: number; at: number } | undefined;
  const choose = (t: Tape, index: number) => (chosen = { tape: t, index, at: clock() });
  const lately = () => (chosen && clock() - chosen.at < CHOSEN && tapes.includes(chosen.tape) ? chosen : undefined);
  let told = { text: '', till: 0 };
  const say = (text: string, seconds = 1.6) => (told = { text, till: clock() + seconds });
  let hover: { tape: Tape; u: number } | 'ground' | undefined;
  let blade = { ax: 0, ay: 0, bx: 0, by: 0, at: -9 };

  /** The tape under a point on the stage, how far along it, and which beat of it is there. */
  function under(x: number, y: number, touch = false) {
    let best: { tape: Tape; s: number; u: number; far: number } | undefined;
    for (const t of tapes) {
      if (Math.abs(y - laneY(t.slot)) > DECK.pitch / 2) continue;
      const { side, s } = nearest(t.beats, t.slot, x, y);
      const far = Math.abs(side) - DECK.tape / 2;
      if (far < (touch ? NEAR.touch : NEAR.mouse) && (!best || far < best.far)) best = { tape: t, s, u: wrap(atHead(t) - s / DECK.beat, t.beats), far };
    }
    return best;
  }
  const showCursor = () => {
    const h = [...hands.values()].at(-1);
    canvas.dataset.cursor = h ? (h.has === 'ground' ? (h.does === 'cut' ? 'cut' : 'make') : 'hold') : hover && hover !== 'ground' ? 'tape' : 'make';
  };
  /** Cuts every tape the stroke from one point to the next goes across. */
  function slash(a: { x: number; y: number }, b: { x: number; y: number }) {
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 2));
    for (const t of tapes) {
      let was = nearest(t.beats, t.slot, a.x, a.y);
      for (let k = 1; k <= steps; k++) {
        const [x, y] = [a.x + ((b.x - a.x) * k) / steps, a.y + ((b.y - a.y) * k) / steps];
        const now = nearest(t.beats, t.slot, x, y);
        if (Math.sign(now.side) !== Math.sign(was.side) && Math.abs(now.side) < DECK.tape * 2 && Math.abs(was.side) < DECK.tape * 2 && cut(t, atHead(t) - now.s / DECK.beat)) {
          scene.print(t.slot, print(sound(t, samples, settings.bpm, SR), t.beats));
          say('Cut');
        }
        was = now;
      }
    }
  }

  canvas.onpointerdown = (e) => {
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    const { x, y } = even.at(e);
    const base = { down: { x: e.clientX, y: e.clientY }, from: { x, y }, x, y, moved: false, last: { x, y, t: clock() } };
    const on = under(x, y, e.pointerType === 'touch');
    if (on) {
      hands.set(e.pointerId, { ...base, has: 'tape', tape: on.tape, does: 'hold', speed: 0, pace: 0 });
      // A finger on a tape brakes it.
      hold(on.tape, 0);
      choose(on.tape, pieceAt(on.tape, on.u).index);
      say(`Tape ${on.tape.slot + 1}: ${on.tape.beats} beats`);
    } else {
      const lane = laneFor(y);
      hands.set(e.pointerId, { ...base, has: 'ground', does: 'new', lane, beats: reach(x) });
    }
    showCursor();
    shell.touched();
  };
  canvas.onpointermove = (e) => {
    const { x, y } = even.at(e);
    const h = hands.get(e.pointerId);
    if (!h) {
      if (e.pointerType === 'touch') return;
      const on = under(x, y);
      hover = on ? { tape: on.tape, u: on.u } : 'ground';
      return showCursor();
    }
    const now = clock();
    const { last } = h;
    Object.assign(h, { x, y });
    if (!h.moved && Math.hypot(e.clientX - h.down.x, e.clientY - h.down.y) > TAP) {
      h.moved = true;
      const [dx, dy] = [x - h.from.x, y - h.from.y];
      if (h.has === 'ground') h.does = Math.abs(dy) > Math.abs(dx) ? 'cut' : 'new';
      else if (h.has === 'tape') {
        const t = h.tape;
        const { s } = nearest(t.beats, t.slot, h.from.x, h.from.y);
        const way = along(t.beats, t.slot, s);
        if (Math.abs(dx * way.dx + dy * way.dy) >= 0.6 * Math.hypot(dx, dy)) h.does = 'drag';
        else {
          // Pulled away from the loop, the piece under the hand comes with it, if there is more than one.
          const { index } = pieceAt(t, wrap(atHead(t) - s / DECK.beat, t.beats));
          const piece = lift(t, index);
          if (piece) {
            hold(t, null);
            refresh(t);
            scene.print(LANES, print(sound({ ...t, beats: piece.beats, pieces: [piece] }, samples, settings.bpm, SR), piece.beats));
            hands.set(e.pointerId, { ...h, has: 'piece', tape: t, piece, index });
            say(`${piece.beats} ${piece.beats === 1 ? 'beat' : 'beats'} of ${named(piece.sample)}`);
          }
        }
      }
    }
    const hand = hands.get(e.pointerId)!;
    if (hand.has === 'ground' && hand.moved) {
      if (hand.does === 'cut') {
        slash(last, { x, y });
        blade = { ax: hand.from.x, ay: hand.from.y, bx: x, by: y, at: now };
      } else hand.beats = reach(x);
    } else if (hand.has === 'tape' && hand.does === 'drag') {
      // With the tape's way it runs fast, against it slow: by how fast the hand goes, as far as the tape's own pace.
      const t = hand.tape;
      const { s } = nearest(t.beats, t.slot, x, y);
      const way = along(t.beats, t.slot, s);
      const dt = Math.max(0.008, now - last.t);
      const pace = ((x - last.x) * way.dx + (y - last.y) * way.dy) / dt / (DECK.beat * (tempo.bpm / 60));
      hand.pace += (pace - hand.pace) * Math.min(1, dt * 12);
      const speed = clamp(1 + 0.2 * Math.tanh((hand.pace - 1) * 0.7), 0.8, 1.18);
      if (Math.abs(speed - hand.speed) > 0.004) {
        hand.speed = speed;
        hold(t, speed);
        say(speed < 0.97 ? 'Slower' : speed > 1.03 ? 'Faster' : `Tape ${t.slot + 1}`, 0.6);
      }
    }
    hand.last = { x, y, t: now };
    showCursor();
  };
  const lift_ = (e: PointerEvent) => {
    const h = hands.get(e.pointerId);
    if (!h) return;
    hands.delete(e.pointerId);
    const gone = e.type !== 'pointerup';
    if (h.has === 'tape') hold(h.tape, null);
    else if (h.has === 'piece') {
      const { tape: from, piece, index } = h;
      const onto = gone ? undefined : landing(h);
      if (onto && insert(onto, piece, wrap(atHead(onto) - nearest(onto.beats, onto.slot, h.x, h.y).s / DECK.beat, onto.beats))) {
        refresh(onto);
        if (onto !== from) say(`Tape ${onto.slot + 1}: ${onto.beats} beats`);
      } else if (gone || onto) {
        // Let go of by the system, or with no room for it where it was put: it goes back.
        from.pieces.splice(index, 0, piece);
        from.beats += piece.beats;
        refresh(from);
        if (onto) say(`That loop is as long as it can be`);
      } else say(`Tape ${from.slot + 1}: ${from.beats} beats`);
    } else if (!gone && (h.does === 'new' || !h.moved)) {
      make(h.lane, h.moved ? h.beats : reach(h.x), current);
      say(`${named(current)}, ${tapes.at(-1)!.beats} beats`);
    }
    showCursor();
  };
  /** The loop a piece in the hand would be spliced into, if it were let go now. */
  function landing(h: { x: number; y: number }) {
    const lane = laneAt(h.y);
    return tapes.find((t) => t.slot === lane && Math.abs(h.y - laneY(lane)) < DECK.pitch / 2);
  }
  canvas.onpointerup = lift_;
  canvas.onpointercancel = lift_;
  canvas.onpointerleave = () => {
    hover = undefined;
  };
  canvas.oncontextmenu = (e) => e.preventDefault();

  // ---- The tray of samples ----

  const chips = new Map<Made, HTMLButtonElement>();
  /** A sample goes on the piece of tape under a point, or makes a loop of its own there. */
  function put(name: string, x: number, y: number, touch = false) {
    const on = under(x, y, touch);
    if (on) {
      const { index } = pieceAt(on.tape, on.u);
      lay(on.tape, index, name);
      if (MADE.includes(name) && !samples.has(name)) ask(name as Made);
      refresh(on.tape);
      choose(on.tape, index);
      say(`${named(name)} on tape ${on.tape.slot + 1}`);
    } else {
      const beats = MADE.includes(name) ? reach(x) : clamp(Math.round(samples.get(name)?.beats ?? 4), 1, LONGEST);
      make(laneFor(y), beats, name);
      say(`${named(name)}, ${beats} beats`);
    }
  }
  const pick = (name: Made) => {
    current = name;
    for (const [n, chip] of chips) chip.ariaPressed = String(n === name);
    shell.renamed();
  };
  for (const { name, label } of SAMPLES) {
    const chip = Object.assign(document.createElement('button'), { type: 'button', textContent: label, title: `${label}: drag it onto a tape, or choose it for the next loop` });
    chip.ariaPressed = String(name === current);
    let drag: { x: number; y: number; moved: boolean } | undefined;
    /** A drag ends in a click as well, which is not one. */
    let dragged = false;
    chip.onpointerdown = (e) => {
      if (e.button !== 0) return;
      chip.setPointerCapture(e.pointerId);
      drag = { x: e.clientX, y: e.clientY, moved: false };
      dragged = false;
    };
    chip.onpointermove = (e) => {
      if (!drag) return;
      drag.moved ||= Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > TAP;
      if (!drag.moved) return;
      chip.classList.add('carried');
      chip.style.translate = `${e.clientX - drag.x}px ${e.clientY - drag.y}px`;
      const { x, y } = even.at(e);
      const on = under(x, y, e.pointerType === 'touch');
      hover = on ? { tape: on.tape, u: on.u } : 'ground';
      carrying = { name, x, y };
    };
    const end = (e: PointerEvent) => {
      const was = drag;
      drag = undefined;
      carrying = undefined;
      chip.classList.remove('carried');
      chip.style.translate = '';
      dragged = !!was?.moved;
      if (!was?.moved || e.type !== 'pointerup') return;
      const { x, y } = even.at(e);
      const inside = e.clientX >= view.left && e.clientX <= view.left + view.width && e.clientY >= view.top && e.clientY <= view.top + view.height;
      if (inside && !(e.clientY > tray.getBoundingClientRect().top - 8)) put(name, x, y, e.pointerType === 'touch');
      shell.touched();
    };
    chip.onpointerup = end;
    chip.onpointercancel = end;
    chip.onclick = () => {
      if (dragged) return void (dragged = false);
      pick(name);
      // A tape that was just touched takes it at once.
      const c = lately();
      if (c) {
        lay(c.tape, Math.min(c.index, c.tape.pieces.length - 1), name);
        if (!samples.has(name)) ask(name);
        refresh(c.tape);
        say(`${label} on tape ${c.tape.slot + 1}`);
      } else {
        ask(name);
        say(`${label} for the next loop`);
      }
    };
    chips.set(name, chip);
    tray.append(chip);
  }
  let carrying: { name: string; x: number; y: number } | undefined;
  /** The lowest the tray can go, in the stage's part of the window: above the tabs. */
  const tabs = document.getElementById('tabs')!;
  let floor = () => view.height - below(16, 96);

  // ---- Your own sounds ----

  let mine = 0;
  /** Recordings and files are named for this visit, so an arrangement from another never finds one of them under its name. */
  const visit = Math.random().toString(36).slice(2, 7);
  /** A recording, from when it is asked for to when it is on tape. `onto` is the tape it goes on, or none for a new one. */
  let mic: { onto?: Tape; from: number; to?: number; began?: number; blocks: Float32Array[]; shift: number; end?: () => void; stream?: MediaStream; done: boolean } | undefined;
  let warned = false;
  const syncMic = () => {
    micButton.ariaPressed = String(!!mic);
    micButton.classList.toggle('rolling', !!mic && beatNow() >= mic.from);
  };
  function stopMic() {
    mic?.end?.();
    mic?.stream?.getTracks().forEach((t) => t.stop());
    mic = undefined;
    syncMic();
  }
  /** What was heard, from its first beat to its last, as a sample on its tape. */
  function landMic() {
    if (!mic || mic.began === undefined || mic.to === undefined) return stopMic();
    const { from, to, blocks, began, shift } = mic;
    const heard = new Float32Array(blocks.reduce((n, b) => n + b.length / 2, 0));
    let at = 0;
    for (const b of blocks) for (let i = 0; i < b.length; i += 2) heard[at++] = b[i];
    const per = (60 / tempo.bpm) * SR;
    const first = Math.round((tempo.timeAt(from) + shift - began) * SR);
    const data = new Float32Array(Math.round((to - from) * per));
    for (let i = 0; i < data.length; i++) data[i] = heard[first + i] ?? 0;
    const name = `mic ${visit} ${++mine}`;
    samples.set(name, own(name, `Mic ${mine}`, data, tempo.bpm, SR));
    const onto = mic.onto && tapes.includes(mic.onto) ? mic.onto : undefined;
    stopMic();
    if (onto) {
      // It goes on where the tape was while it was heard.
      onto.pieces = [{ beats: onto.beats, sample: name, from: wrap(-(from - onto.start), onto.beats) }];
      refresh(onto);
      say(`On tape ${onto.slot + 1}`);
    } else {
      const t = make(laneFor(0), to - from, name);
      t.start = from;
      refresh(t);
      say(`Tape ${t.slot + 1}: ${t.beats} beats`);
    }
  }
  micButton.onclick = async () => {
    if (mic) {
      // A second press: what is new is ended at the next bar; on a tape, or before it began, it is left.
      if (!mic.onto && mic.to === undefined && beatNow() >= mic.from) mic.to = clamp(Math.ceil((beatNow() - 0.2) / 4) * 4, mic.from + 4, mic.from + LONGEST);
      else stopMic();
      return syncMic();
    }
    if (!synth.running || !navigator.mediaDevices?.getUserMedia) return tell('The microphone cannot be used here. Try a current Chrome, Safari or Firefox.');
    const onto = lately()?.tape;
    mic = { onto, from: Infinity, blocks: [], shift: 0, done: false };
    syncMic();
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false } });
    } catch {
      mic = undefined;
      syncMic();
      return tell('The microphone could not start. Allow it for this page in the site settings, then try again.');
    }
    if (!mic) return stream.getTracks().forEach((t) => t.stop());
    if (!warned) tell('Recording from your microphone. Nothing you record leaves this device.');
    warned = true;
    const from = Math.ceil((beatNow() + 0.5) / 4) * 4;
    const latency = (stream.getAudioTracks()[0]?.getSettings() as { latency?: number }).latency ?? 0.01;
    Object.assign(mic, { stream, from, to: onto ? from + onto.beats : undefined, shift: synth.latency + latency });
    const m = mic;
    m.end = synth.listen(stream, (said: Taped) => {
      if (typeof said === 'number') m.began = said;
      else if (said) m.blocks.push(said);
      else if (mic === m) landMic();
    });
    shell.touched();
  };

  /** A sound file, made a sample, and put where it was dropped, or on the tape chosen, or on a new one. */
  async function take(file: File, where?: { x: number; y: number }) {
    try {
      if (file.size > BIGGEST) throw new Error();
      const decoded = await new OfflineAudioContext(1, 1, SR).decodeAudioData(await file.arrayBuffer());
      const per = (60 / tempo.bpm) * SR;
      const data = new Float32Array(Math.min(decoded.length, Math.round(LONGEST * per)));
      for (let c = 0; c < decoded.numberOfChannels; c++) {
        const ch = decoded.getChannelData(c);
        for (let i = 0; i < data.length; i++) data[i] += ch[i] / decoded.numberOfChannels;
      }
      const name = `file ${visit} ${++mine}`;
      samples.set(name, own(name, file.name.replace(/\.[^.]*$/, '').slice(0, 24) || 'File', data, tempo.bpm, SR));
      const c = lately();
      if (where) put(name, where.x, where.y);
      else if (c) {
        lay(c.tape, Math.min(c.index, c.tape.pieces.length - 1), name);
        refresh(c.tape);
        say(`${named(name)} on tape ${c.tape.slot + 1}`);
      } else put(name, -1e3, laneY(laneFor(0)));
    } catch {
      tell('That file could not be read as sound. Try a WAV, MP3 or M4A file.');
    }
  }
  document.getElementById('add-sound')!.onclick = () => picker.click();
  picker.onchange = () => {
    const [file] = picker.files ?? [];
    picker.value = '';
    if (file) void take(file);
  };

  // ---- Keys ----

  const keys = new Map<string, { id: number; pitch: number }>();
  const sustained = new Set<number>();
  let pedal = false;
  let ids = 0;
  const shift = { col: 0, row: 0 };
  const damp = (id: number) => synth.send({ type: 'damp', id });
  const play = (key: string, pitch: number, vel: number) => {
    const id = ++ids;
    keys.set(key, { id, pitch });
    if (!early()) synth.send({ type: 'note', id, pitch, vel });
  };

  const empty = () => {
    stopMic();
    for (const t of [...tapes]) takeOff(t);
  };
  document.getElementById('erase')!.onclick = empty;

  /** What there is when it is first opened. */
  function begin() {
    empty();
    for (const { slot, sample, beats } of START) {
      const t = loop(slot, beats, sample, 0);
      tapes.push(t);
      ask(sample);
      refresh(t);
    }
    pick(FIRST);
    ask(FIRST);
    chosen = undefined;
    show();
  }
  tune();
  begin();

  return {
    settings, defaults: DEFAULTS, store: STORE, groups: GROUPS, scope, settles: 1,
    changed(which) {
      if (!which || ['key', 'scale', 'temperament', 'octave'].includes(which)) tune();
      pushSound();
      if (!which || ['key', 'scale', 'temperament', 'a4', 'bpm'].includes(which)) remake(which ? 350 : 0);
      show();
    },
    hint() {
      const text = (press: string) => `Hold a tape to stop it, or swipe across one to cut it. ${press} the ground for a loop of ${named(current)}.`;
      return { mouse: text('Click'), touch: text('Tap') };
    },
    reset() {
      Object.assign(settings, DEFAULTS);
      Object.assign(shift, { col: 0, row: 0 });
      hands.clear();
      begin();
    },
    wake() {
      pushSound();
      show();
      for (const t of tapes) refresh(t);
    },
    layout() {
      scene.resize();
      const lowest = Math.min(view.height - below(16, 96), tabs.getBoundingClientRect().top - view.top - 10);
      floor = () => lowest;
    },
    play() {
      // A recording on a tape ends by itself once it has gone round once, and a new one at the bar it was ended on.
      if (mic?.to !== undefined && !mic.done && synth.time > tempo.timeAt(mic.to) + mic.shift + 0.05) {
        mic.done = true;
        mic.end?.();
      }
      if (mic && !mic.onto && mic.to === undefined && beatNow() > mic.from + LONGEST) mic.to = mic.from + LONGEST;
    },
    keys: {
      note: (key, midi, vel) => play(key, tuning.tune(midi), vel),
      place(key, col, row, vel) {
        play(key, tuning.note(Math.max(0, col + shift.col + (row + shift.row) * tuning.size)).pitch, vel);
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
    draw(dt, now) {
      const beat = beatHeard();
      const flutter = calm ? 0 : settings.wow;
      const lanes: (LaneLook | undefined)[] = Array(LANES).fill(undefined);
      const c = lately();
      const fresh = c ? clamp((CHOSEN - (clock() - c.at)) / 1.5, 0, 1) : 0;
      const holding = [...hands.values()];
      for (const t of tapes) {
        const m = motion(t.slot);
        lanes[t.slot] = {
          beats: t.beats, at: atHead(t, beat), level: Math.min(1, (m.level / 0.25) ** 0.7) * gains[t.slot + 2], speed: m.speed, flutter: flutter * Math.min(1, m.speed),
          chosen: (pointed === t ? 1 : 0) + (hover !== 'ground' && hover?.tape === t ? 0.6 : 0), splices: splices(t),
          held: holding.some((h) => h.has === 'tape' && h.tape === t) ? 1 : 0,
        };
      }
      const piece = holding.find((h): h is Extract<Hand, { has: 'piece' }> => h.has === 'piece');
      const making = holding.find((h): h is Extract<Hand, { has: 'ground' }> => h.has === 'ground' && h.does === 'new');
      const ghost = making ? { lane: making.lane, beats: making.moved ? making.beats : reach(making.x), there: 1 }
        : carrying && hover === 'ground' ? { lane: laneFor(carrying.y), beats: reach(carrying.x), there: 0.8 }
        : mic && !mic.onto && beat >= mic.from ? { lane: laneFor(0), beats: clamp(Math.ceil((beat - mic.from + 0.01) / 4) * 4, 4, LONGEST), there: 0.7 } : undefined;
      const target = carrying && hover && hover !== 'ground' ? { tape: hover.tape, index: pieceAt(hover.tape, hover.u).index, there: 1 } : c ? { ...c, there: fresh } : undefined;
      const range = target && { from: splices(target.tape)[target.index], to: splices(target.tape)[target.index] + target.tape.pieces[target.index].beats };
      scene.draw(dt, now, lanes, {
        piece: piece && { x: piece.x, y: piece.y, beats: piece.piece.beats, there: landing(piece) ? 1 : 0.72 },
        pick: target && range && { lane: target.tape.slot, from: range.from, to: range.to, there: target.tape.pieces.length > 1 ? target.there : target.there * 0.5 },
        ghost,
        blade: { ...blade, there: clamp(1 - (now - blade.at) / 0.35, 0, 1) },
        hands: holding.filter((h) => h.has === 'tape').map((h) => ({ x: h.x, y: h.y, press: 1 })),
      });

      for (const [t, sign] of signs) {
        const { x, y } = even.shown(DECK.head + run(t.beats) + DECK.r + (narrow ? 22 : 40), laneY(t.slot));
        sign.style.translate = `${x.toFixed(1)}px ${y.toFixed(1)}px`;
        sign.classList.toggle('off', !gains[t.slot + 2]);
      }
      // The tray lies under the lanes, or above the buttons on a phone.
      const { scale } = even.frame();
      const at = even.shown(DECK.head + DECK.r + DECK.tape, DECK.top + DECK.pitch * LANES + (narrow ? 12 : 46));
      const size = narrow ? Math.min(1, view.width / 390) : Math.min(1, Math.max(0.8, scale * 1.15));
      tray.style.scale = String(size);
      tray.style.translate = `${narrow ? (view.width - tray.offsetWidth * size) / 2 : at.x}px ${Math.min(at.y, floor() - tray.offsetHeight * size)}px`;
      syncMic();
    },
    readout(now) {
      if (mic && mic.from !== Infinity) {
        const beat = beatNow();
        if (beat < mic.from) return `Recording in ${Math.ceil(mic.from - beat)}`;
        return mic.to !== undefined && !mic.onto ? 'Recording, to the end of this bar' : `Recording${mic.onto ? ` on tape ${mic.onto.slot + 1}` : ''}`;
      }
      for (const h of hands.values()) {
        if (h.has === 'piece') {
          const onto = landing(h);
          return onto ? `${h.piece.beats} beats of ${named(h.piece.sample)}: let go to splice it into tape ${onto.slot + 1}` : `${h.piece.beats} beats of ${named(h.piece.sample)}: let go to take it off`;
        }
        if (h.has === 'tape' && h.does === 'hold' && now - h.last.t > 0.3) return `Tape ${h.tape.slot + 1} stopped`;
      }
      if (now < told.till) return told.text;
      const key = [...keys.values()].at(-1);
      if (key) return tuning.spell(key.pitch);
      if (hover && hover !== 'ground') {
        const p = hover.tape.pieces[pieceAt(hover.tape, hover.u).index];
        return `Tape ${hover.tape.slot + 1}: ${named(p.sample)}${p.lost ? ', not kept' : ''}`;
      }
      return '';
    },
    letGo() {
      for (const h of hands.values()) {
        if (h.has === 'tape') hold(h.tape, null);
        if (h.has === 'piece') {
          h.tape.pieces.splice(h.index, 0, h.piece);
          h.tape.beats += h.piece.beats;
          refresh(h.tape);
        }
      }
      hands.clear();
      hover = undefined;
      showCursor();
    },
    stop() {
      this.keys.silence();
      this.letGo();
      empty();
      synth.send({ type: 'panic' });
    },
    keep: () => ({ tapes: kept(tapes, known) }),
    open(saved) {
      this.letGo();
      empty();
      const back = opened(obj(saved).tapes, known);
      tapes.push(...back);
      for (const t of back) for (const p of t.pieces) if (MADE.includes(p.sample)) ask(p.sample as Made);
      for (const t of back) refresh(t);
      if (back.some((t) => t.pieces.some((p) => p.lost))) tell('Recordings and sound files are not kept in arrangements, so where they were the tape is blank.');
      show();
    },
    audio(file, where) {
      const inside = where.clientX >= view.left && where.clientX <= view.left + view.width && where.clientY >= view.top && where.clientY <= view.top + view.height;
      void take(file, inside ? even.at(where) : undefined);
    },
  };
}


