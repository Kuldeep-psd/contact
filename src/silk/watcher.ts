import { HandLandmarker } from '@mediapipe/tasks-vision';
import loader from '@mediapipe/tasks-vision/vision_wasm_module_internal.js?url';
import binary from '@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url';

/** Looks for hands on a thread of its own, as each look takes longer than the page has between two frames. */

/** Google's model of hands. Fetched only when the camera is first turned on, and kept by the browser after that. */
const MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

// The library would tell Google every minute how it is running. It only ever has things to fetch, so nothing is let out.
const { fetch } = self;
self.fetch = (what, how) => ((how?.method ?? (what instanceof Request ? what.method : 'GET')).toUpperCase() === 'GET' ? fetch(what, how) : Promise.reject(new TypeError('Not sent')));

const page = self as unknown as Worker;
let watcher: HandLandmarker;
/** First told what to run on, and then given pictures, one at a time. */
page.onmessage = async ({ data }: MessageEvent<{ delegate: 'GPU' | 'CPU' } | { picture: ImageBitmap; time: number }>) => {
  if ('delegate' in data) {
    try {
      const baseOptions = { modelAssetPath: MODEL, delegate: data.delegate };
      watcher = await HandLandmarker.createFromOptions({ wasmLoaderPath: loader, wasmBinaryPath: binary }, { baseOptions, runningMode: 'VIDEO', numHands: 2, minHandDetectionConfidence: 0.7 });
      page.postMessage({ ready: true });
    } catch (e) {
      page.postMessage({ failed: String(e) });
    }
    return;
  }
  const { picture, time } = data;
  try {
    page.postMessage({ hands: watcher.detectForVideo(picture, time).landmarks, time });
  } catch {
    // Said all the same, so that the next picture is sent.
    page.postMessage({});
  }
  picture.close();
};
