import * as THREE from 'three';
import { narrow } from '../device';
import { Pace } from '../pace';
import { even, view } from '../stage';
import { LANES } from './deck';
import type { Piece } from './tapes';
import { DECK_FRAG, FULL_VERT, GROUND_FRAG, HANDS, PRINT, PRINT_ROWS, PRINT_WIDTH, SPLICES } from './shaders';

/** A loop as it is drawn. `at` is the beat of it at the head; `chosen`, `held` and `pointed` run 0..1. */
export interface LaneLook { beats: number; at: number; level: number; chosen: number; speed: number; held: number; flutter: number; splices: number[] }
/** What hands are doing: a piece held up, a loop being made, a knife's stroke. All in stage units. */
export interface Doing {
  /** The piece a tap would turn round, and the last one that was: its lane and where it is on the tape. `round` goes from -1, as it was, to 1. */
  lit?: { lane: number; from: number; beats: number };
  turned?: { lane: number; from: number; beats: number; round: number };
  piece?: { x: number; y: number; beats: number; there: number };
  ghost?: { lane: number; beats: number; there: number };
  blade?: { ax: number; ay: number; bx: number; by: number; there: number };
  hands: { x: number; y: number; press: number }[];
}

/** Draws the deck and the loops on it. Holds no musical state. */
export class Scene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly ground = new THREE.Scene();
  private readonly camera = new THREE.Camera();
  private readonly pace = new Pace(narrow);
  private readonly target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  private readonly prints = new Uint8Array(PRINT_WIDTH * PRINT_ROWS * 2);
  private readonly printed = new THREE.DataTexture(this.prints, PRINT_WIDTH, PRINT_ROWS, THREE.RGFormat, THREE.UnsignedByteType);
  private readonly uniforms = {
    uRes: { value: new THREE.Vector2(1, 1) }, uFrom: { value: new THREE.Vector2() }, uRatio: { value: 1 }, uTime: { value: 0 },
    uGround: { value: this.target.texture }, uPrint: { value: this.printed },
    uLane: { value: Array.from({ length: LANES }, () => new THREE.Vector4()) },
    uMove: { value: Array.from({ length: LANES }, () => new THREE.Vector4()) },
    uColour: { value: Array.from({ length: LANES }, () => new THREE.Vector3()) },
    uSplice: { value: new Float32Array(LANES * SPLICES) }, uSplices: { value: new Float32Array(LANES) },
    uPiece: { value: new THREE.Vector4() }, uGhost: { value: new THREE.Vector4() },
    uLit: { value: new THREE.Vector4() }, uTurned: { value: new THREE.Vector4() },
    uBlade: { value: new THREE.Vector4() }, uBladeThere: { value: 0 },
    uHands: { value: Array.from({ length: HANDS }, () => new THREE.Vector4()) },
  };

  constructor(canvas: HTMLCanvasElement, colours: [number, number, number][]) {
    this.renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // Colours in the shaders are already display values.
    this.printed.magFilter = this.printed.minFilter = THREE.LinearFilter;
    this.printed.wrapS = THREE.RepeatWrapping;
    colours.forEach((c, i) => this.uniforms.uColour.value[i].set(...c));
    const look = (fragmentShader: string) => new THREE.ShaderMaterial({ vertexShader: FULL_VERT, fragmentShader, uniforms: this.uniforms, glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false });
    for (const [to, frag] of [[this.ground, GROUND_FRAG], [this.scene, DECK_FRAG]] as const) {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), look(frag));
      mesh.frustumCulled = false;
      to.add(mesh);
    }
  }

  resize() {
    const { ratio } = this.pace;
    const { scale, from } = even.frame();
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(view.width, view.height, false);
    this.uniforms.uRes.value.set(view.width / scale, view.height / scale);
    this.uniforms.uFrom.value.set(from.x, from.y);
    this.uniforms.uRatio.value = ratio * scale;
    this.target.setSize(Math.floor(view.width * ratio), Math.floor(view.height * ratio));
    this.renderer.setRenderTarget(this.target);
    this.renderer.render(this.ground, this.camera);
    this.renderer.setRenderTarget(null);
  }

  /** What is printed along a lane's tape, PRINT points a beat, and which of its pieces show their back; the last row is for a piece in the hand. */
  print(row: number, loudness: Float32Array, pieces: Piece[]) {
    const at = row * PRINT_WIDTH * 2;
    this.prints.fill(0, at, at + PRINT_WIDTH * 2);
    for (let i = 0; i < Math.min(PRINT_WIDTH, loudness.length); i++) this.prints[at + i * 2] = Math.round(loudness[i] * 255);
    let from = 0;
    for (const { beats, back } of pieces) {
      if (back) for (let i = from * PRINT; i < Math.min(PRINT_WIDTH, (from + beats) * PRINT); i++) this.prints[at + i * 2 + 1] = 255;
      from += beats;
    }
    this.printed.needsUpdate = true;
  }

  draw(dt: number, time: number, lanes: (LaneLook | undefined)[], doing: Doing) {
    const u = this.uniforms;
    u.uTime.value = time % 1000;
    for (let i = 0; i < LANES; i++) {
      const l = lanes[i];
      u.uLane.value[i].set(l?.beats ?? 0, l?.at ?? 0, l?.level ?? 0, l?.chosen ?? 0);
      u.uMove.value[i].set(l?.speed ?? 1, l?.held ?? 0, l?.flutter ?? 0, 0);
      const splices = l?.splices.slice(0, SPLICES) ?? [];
      u.uSplices.value[i] = splices.length;
      splices.forEach((s, k) => (u.uSplice.value[i * SPLICES + k] = s));
    }
    const { lit, turned, piece, ghost, blade, hands } = doing;
    u.uLit.value.set(lit?.lane ?? -1, lit?.from ?? 0, lit?.beats ?? 0, 0);
    u.uTurned.value.set(turned?.lane ?? -1, turned?.from ?? 0, turned?.beats ?? 0, turned?.round ?? 1);
    u.uPiece.value.set(piece?.x ?? 0, piece?.y ?? 0, piece?.beats ?? 0, piece?.there ?? 0);
    u.uGhost.value.set(ghost?.lane ?? 0, ghost?.beats ?? 0, ghost?.there ?? 0, 0);
    u.uBlade.value.set(blade?.ax ?? 0, blade?.ay ?? 0, blade?.bx ?? 0, blade?.by ?? 0);
    u.uBladeThere.value = blade?.there ?? 0;
    u.uHands.value.forEach((v, i) => v.set(hands[i]?.x ?? 0, hands[i]?.y ?? 0, hands[i]?.press ?? 0, 0));
    // Before drawing, since it wipes the canvas.
    if (this.pace.step(dt)) this.resize();
    this.renderer.render(this.scene, this.camera);
  }
}
