import type { Mark } from './gesture';

/** What looks at hands: made once, and only when first wanted. */
let seeing: Promise<Worker> | undefined;
const make = (delegate: 'GPU' | 'CPU') =>
  new Promise<Worker>((ok, no) => {
    const watcher = new Worker(new URL('./watcher.ts', import.meta.url), { type: 'module' });
    const fail = (why: unknown) => {
      watcher.terminate();
      no(why);
    };
    watcher.onerror = fail;
    watcher.onmessage = ({ data }) => (data.ready ? ok(watcher) : fail(data.failed));
    watcher.postMessage({ delegate });
  });

/** The camera facing you, and the hands in it. What it sees is looked at here, on this device, and goes nowhere. */
export class Camera {
  /** What it sees, for the small window that shows it. */
  readonly video = Object.assign(document.createElement('video'), { muted: true, playsInline: true });
  private stream?: MediaStream;
  private frame = 0;
  /** Changes with every start and stop, so that a start that is overtaken gives up. */
  private turn = 0;
  /** Called with every new picture: the marks of each hand in it, and seconds on the page's clock. */
  constructor(private seen: (hands: Mark[][], time: number) => void) {}

  /** The picture's width for its height. */
  get wide() {
    return this.video.videoWidth / this.video.videoHeight || 4 / 3;
  }

  get on() {
    return !!this.stream;
  }

  /** Throws, with words for a person, if there is no camera or it may not be used. */
  async start() {
    const turn = ++this.turn;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot use a camera here.');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: 640, height: 480 }, audio: false });
    } catch (e) {
      const name = (e as Error).name;
      throw new Error(name === 'NotAllowedError' ? 'Hands needs the camera, and it was not allowed.' : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'Hands needs a camera, and none was found.' : 'The camera could not be started.');
    }
    if (turn !== this.turn) return stream.getTracks().forEach((t) => t.stop());
    this.stream = stream;
    this.video.srcObject = stream;
    try {
      const [watcher] = await Promise.all([(seeing ??= make('GPU').catch(() => make('CPU'))), this.video.play()]);
      if (turn !== this.turn) return;
      let last = -1;
      // One picture at a time, so that it is always the newest that is looked at.
      let busy = false;
      watcher.onmessage = ({ data }) => {
        busy = false;
        if (turn !== this.turn) return;
        if (data.hands) this.seen(data.hands, data.time / 1000);
        // `seen` may have turned the camera off.
        if (turn === this.turn) look();
      };
      const each = () => {
        this.frame = requestAnimationFrame(each);
        look();
      };
      const look = async () => {
        if (busy || this.video.readyState < 2 || this.video.currentTime === last) return;
        busy = true;
        last = this.video.currentTime;
        const time = performance.now();
        try {
          const picture = await createImageBitmap(this.video);
          watcher.postMessage({ picture, time }, [picture]);
        } catch {
          // The camera stopped, or had no picture just then.
          busy = false;
        }
      };
      each();
    } catch {
      if (turn !== this.turn) return;
      seeing = undefined;
      this.stop();
      throw new Error('Hands could not be loaded. It needs to be online the first time.');
    }
  }

  stop() {
    this.turn++;
    cancelAnimationFrame(this.frame);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = undefined;
    this.video.srcObject = null;
  }
}

/** The bones between the marks of a hand: the palm, then each finger from the wrist out. */
const BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]];
/** The tips of thumb and first finger, which pinch to take hold. */
const TIPS = [4, 8];

/** Draws over the camera's picture what it found: each hand's marks, and thumb and finger joined and lit where they pinch. */
export function sketch(canvas: HTMLCanvasElement, found: Mark[][], pinched: boolean[]) {
  const scale = devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) Object.assign(canvas, { width: Math.round(w * scale), height: Math.round(h * scale) });
  const g = canvas.getContext('2d')!;
  g.setTransform(scale, 0, 0, scale, 0, 0);
  g.clearRect(0, 0, w, h);
  const p = (m: Mark) => [m.x * w, m.y * h] as const;
  const dot = (m: Mark, r: number) => (g.beginPath(), g.arc(...p(m), r, 0, 2 * Math.PI));
  found.forEach((marks, i) => {
    g.lineWidth = 1.5;
    g.strokeStyle = '#f8e9e2aa';
    g.beginPath();
    for (const [a, b] of BONES) (g.moveTo(...p(marks[a])), g.lineTo(...p(marks[b])));
    g.stroke();
    g.fillStyle = '#f8e9e2';
    for (const m of marks) (dot(m, 2), g.fill());
    const [thumb, finger] = TIPS.map((t) => marks[t]);
    if (pinched[i]) {
      // Where they meet is what holds the silk.
      const mid = { x: (thumb.x + finger.x) / 2, y: (thumb.y + finger.y) / 2 };
      g.fillStyle = '#ffd9a055';
      dot(mid, 14), g.fill();
      g.lineWidth = 3;
      g.strokeStyle = '#ffd9a0';
      g.beginPath(), g.moveTo(...p(thumb)), g.lineTo(...p(finger)), g.stroke();
    }
    g.lineWidth = 2;
    g.strokeStyle = g.fillStyle = '#ffd9a0';
    for (const tip of [thumb, finger]) (dot(tip, 5), pinched[i] ? g.fill() : g.stroke());
  });
}
