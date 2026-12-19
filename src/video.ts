import type { AudioCodec, VideoCodec } from 'mediabunny';
import { coarse, narrow } from './device';
import type { Make } from './film';
import { HEAD } from './synth/wav';
import { Pace } from './pace';
import type { Take } from './take';

interface Size { width: number; height: number }
/** A video has the shape of the window it was played in, and no more in it than one of 1920 by 1080. Encoders want even numbers. */
export function shape({ width, height }: Size) {
  const by = Math.min(1920 / Math.max(width, height), Math.sqrt((1920 * 1080) / (width * height)));
  return [width, height].map((n) => 2 * Math.round((n * by) / 2));
}
/** shortcut: where it cannot be written to disk a whole video is held in memory, so this is as many seconds as fit; raise it once every browser can. */
export const LONGEST = coarse ? 180 : 300;
const RATE = 60;
/** How much larger than that a video is, and the bits a second that takes: thousands of moving blades smear with any less. */
const FINE = { by: 2, bits: 60e6 };
const PLAIN = { by: 1, bits: 24e6 };
/** Phones, tablets and small computers have less memory, and a long video at its finest is a huge file. Only some browsers say how much there is. */
const small = coarse || ((navigator as { deviceMemory?: number }).deviceMemory ?? 8) < 8;
const detail = (seconds: number) => (small || seconds > 120 ? PLAIN : FINE);

/** What went wrong, in words for whoever asked for the video. */
export class Told extends Error {}
const fetched = <T>(part: Promise<T>) =>
  part.catch(() => {
    throw new Told('Contact could not load what it needs to make a video. Check your connection and try again. If it still fails, export the audio first, then reload the page.');
  });

/** Opens a page that nobody sees, which goes through the recording again. `width` and `height` are the pixels it draws, `fine` how many to one of the page's. */
async function open(width: number, height: number, fine: number, signal: AbortSignal) {
  const frame = Object.assign(document.createElement('iframe'), { className: 'film', tabIndex: -1, ariaHidden: 'true' });
  Object.assign(frame.style, { width: `${width / fine}px`, height: `${height / fine}px` });
  const ready = new Promise<Make>((resolve, reject) => {
    addEventListener('film', (e) => resolve((e as CustomEvent<Make>).detail), { once: true, signal });
    signal.addEventListener('abort', () => reject(signal.reason));
    setTimeout(() => reject(new Told('The video could not be started. Reload the page and try again.')), 20000);
  });
  frame.src = `${location.pathname}#film=${fine}&stage=${narrow ? 'tall' : 'wide'}`;
  document.body.append(frame);
  return { frame, ready };
}

/** Gives the page a moment, without the wait that timers have in a hidden one. */
const { port1, port2 } = new MessageChannel();
const breathe = () =>
  new Promise<void>((resolve) => {
    port1.onmessage = () => resolve();
    port2.postMessage(0);
  });

/** A file of the browser's own on disk, which the next video takes the place of. Older and private windows have none. */
async function onDisk(name: string) {
  try {
    const file = await (await navigator.storage.getDirectory()).getFileHandle(name, { create: true });
    return { file, stream: await file.createWritable() };
  } catch {
    return undefined;
  }
}

/** Films a recording between two of its moments. `audio` is its sound between them. */
export async function video(take: Take, from: number, audio: Blob, signal: AbortSignal, progress: (part: number) => void) {
  const m = await fetched(import('mediabunny'));
  const { sampleRate } = take;
  const seconds = (audio.size - HEAD) / 6 / sampleRate;
  const sound = { numberOfChannels: 2, sampleRate, quality: new m.Quality({ bitrate: 256e3 }) };
  const { window } = take.from;
  const [w, h] = shape(window);
  // An MP4 opens everywhere, so a smaller one is better than a finer WebM.
  let codec: VideoCodec | null = null;
  let { by, bits } = PLAIN;
  for (const codecs of [['avc'], ['vp9', 'vp8']] as VideoCodec[][])
    for (const d of new Set([detail(seconds), PLAIN])) {
      if (codec) break;
      ({ by, bits } = d);
      codec = await m.getFirstEncodableVideoCodec(codecs, { width: w * by, height: h * by, frameRate: RATE, quality: new m.Quality({ bitrate: bits }) });
    }
  const [width, height] = [w * by, h * by];
  if (!codec) throw new Told('This browser cannot make videos. A current Chrome, Edge, Safari or Firefox can.');
  let heard: AudioCodec | null = null;
  if (codec === 'avc') {
    if (!(await m.canEncodeAudio('aac', sound))) (await fetched(import('@mediabunny/aac-encoder'))).registerAacEncoder();
    heard = 'aac';
  } else heard = 'opus';
  signal.throwIfAborted();
  const kind = codec === 'avc' ? 'mp4' : 'webm';
  const disk = await onDisk(`video.${kind}`);
  const memory = new m.BufferTarget();
  const output = new m.Output({ format: kind === 'mp4' ? new m.Mp4OutputFormat({ fastStart: false }) : new m.WebMOutputFormat(), target: disk ? new m.StreamTarget(disk.stream, { chunked: true }) : memory });
  const picture = document.createElement('canvas');
  Object.assign(picture, { width, height });
  const g = picture.getContext('2d', { alpha: false })!;
  const pictures = new m.CanvasSource(picture, { codec, quality: new m.Quality({ bitrate: bits }), keyFrameInterval: 2 });
  const sounds = new m.AudioSampleSource({ codec: heard, quality: sound.quality });
  output.addVideoTrack(pictures, { frameRate: RATE });
  output.addAudioTrack(sounds);

  // Laid out as it was in the window, so that everything in it is as large as it was there. Computers draw it finer than a small video needs.
  const drawn = [w, h].map((n) => n * (coarse && narrow ? PLAIN : FINE).by);
  Pace.held = true;
  const { frame, ready } = await open(drawn[0], drawn[1], drawn[0] / window.width, signal);
  try {
    const make = await ready;
    await output.start();
    const film = make(take, drawn[0], drawn[1]);
    // What was cut off at the start is gone through as well, as it led to the rest.
    let since = performance.now();
    const rest = async () => {
      if (performance.now() - since > 30) {
        await breathe();
        since = performance.now();
      }
      signal.throwIfAborted();
    };
    for (let t = 0; t < from; t += 2 / RATE) {
      film.frame(t);
      await rest();
    }
    const frames = Math.max(1, Math.round(seconds * RATE));
    let second = 0;
    for (let n = 0; n < frames; n++) {
      const t = from + n / RATE;
      film.frame(t);
      g.drawImage(film.canvas, 0, 0, width, height);
      for (const h of film.hands) mark(g, h.x * width, h.y * height, h.down, t - h.since, Math.min(width, height) / 1080);
      await pictures.add(n / RATE, 1 / RATE);
      if (n / RATE >= second) {
        const size = sampleRate * 6;
        const bytes = new DataView(await audio.slice(HEAD + second * size, HEAD + (second + 1) * size).arrayBuffer());
        const data = new Float32Array(bytes.byteLength / 3);
        for (let i = 0; i < data.length; i++) data[i] = (bytes.getUint16(i * 3, true) | (bytes.getInt8(i * 3 + 2) << 16)) / 8388608;
        if (data.length) {
          const sample = new m.AudioSample({ data, format: 'f32', numberOfChannels: 2, sampleRate, timestamp: second });
          await sounds.add(sample);
          sample.close();
        }
        second++;
      }
      progress(n / frames);
      await rest();
    }
    await output.finalize();
    return { file: disk ? await disk.file.getFile() : new Blob([memory.buffer!], { type: `video/${kind}` }), kind };
  } finally {
    Pace.held = false;
    if (output.state === 'started') await output.cancel();
    frame.remove();
  }
}

/** Shows a hand, so that it can be seen being played. One that only points fades when it has not moved for a while. */
function mark(g: CanvasRenderingContext2D, x: number, y: number, down: boolean, still: number, size: number) {
  const there = down ? 1 : Math.max(0, Math.min(1, 2 - still)) * 0.7;
  if (!there) return;
  g.globalAlpha = there;
  for (const [colour, width] of [['#0007', 6], ['#fff', 3]] as const) {
    g.beginPath();
    g.arc(x, y, (down ? 26 : 15) * size, 0, 2 * Math.PI);
    g.strokeStyle = colour;
    g.lineWidth = width * size;
    g.stroke();
  }
  if (down) {
    g.fillStyle = '#fff5';
    g.fill();
  }
  g.globalAlpha = 1;
}
