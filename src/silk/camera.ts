import type { HandLandmarker } from '@mediapipe/tasks-vision';
import loader from '@mediapipe/tasks-vision/vision_wasm_internal.js?url';
import binary from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url';
import type { Mark } from './gesture';

/** Google's model of hands. Fetched only when the camera is first turned on, and kept by the browser after that. */
const MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

/** What looks at hands: made once, and only when first wanted. */
let seeing: Promise<HandLandmarker> | undefined;
async function make() {
  const { HandLandmarker } = await import('@mediapipe/tasks-vision');
  const files = { wasmLoaderPath: loader, wasmBinaryPath: binary };
  const options = (delegate: 'GPU' | 'CPU') => ({ baseOptions: { modelAssetPath: MODEL, delegate }, runningMode: 'VIDEO' as const, numHands: 2 });
  try {
    return await HandLandmarker.createFromOptions(files, options('GPU'));
  } catch {
    return await HandLandmarker.createFromOptions(files, options('CPU'));
  }
}

/** The camera facing you, and the hands in it. What it sees is looked at here, on this device, and goes nowhere. */
export class Camera {
  private video = Object.assign(document.createElement('video'), { muted: true, playsInline: true });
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
      const [hands] = await Promise.all([(seeing ??= make()), this.video.play()]);
      if (turn !== this.turn) return;
      let last = -1;
      const look = () => {
        this.frame = requestAnimationFrame(look);
        if (this.video.readyState < 2 || this.video.currentTime === last) return;
        last = this.video.currentTime;
        const now = performance.now();
        this.seen(hands.detectForVideo(this.video, now).landmarks, now / 1000);
      };
      look();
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
