import * as THREE from 'three';
import { narrow } from '../device';
import { Pace } from '../pace';
import { BEAD_FRAG, BEAD_VERT, COLUMNS, FULL_VERT, ROD_FRAG, ROD_VERT, SHOW_FRAG, WALL_FRAG } from './shaders';

/** A rod as it is drawn. `hand` is how much it is being pointed at, `swing` how far it bows in pixels, `turn` where in its swing it is. */
export interface RodLook { ax: number; ay: number; bx: number; by: number; hand: number; swing: number; turn: number }
/** `kind` is a place in MATERIALS, or MOUTH. */
export interface BeadLook { x: number; y: number; r: number; there: number; colour: [number, number, number]; kind: number }
export const MOUTH = 3;

const RODS = 32;
const BEADS = 320;
export const THICK = narrow ? 3.6 : 4.4;

/** Draws the wall and what hangs and falls in front of it. Holds no musical state. */
export class Scene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly wall = new THREE.Scene();
  private readonly camera = new THREE.Camera();
  private readonly pace = new Pace(narrow);
  private readonly target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  private readonly uniforms = {
    uRes: { value: new THREE.Vector2(1, 1) }, uRatio: { value: 1 }, uWall: { value: this.target.texture },
    uColumns: { value: 1 }, uTonic: { value: new Float32Array(COLUMNS) }, uGlow: { value: new Float32Array(COLUMNS) },
  };
  private readonly rods = this.instances({ aEnds: 4, aState: 4 }, RODS);
  /** What is behind the rods, and what is in front of them. */
  private readonly behind = this.instances({ aPlace: 4, aLook: 4 }, BEADS);
  private readonly beads = this.instances({ aPlace: 4, aLook: 4 }, BEADS);

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // Colours in the shaders are already display values.
    const look = (vertexShader: string, fragmentShader: string, shadow = 0) =>
      new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms: { ...this.uniforms, uShadow: { value: shadow } }, glslVersion: THREE.GLSL3, transparent: true, premultipliedAlpha: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
    const full = new THREE.PlaneGeometry(2, 2);
    const add = (to: THREE.Scene, geometry: THREE.BufferGeometry, material: THREE.Material) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      mesh.renderOrder = to.children.length;
      to.add(mesh);
    };
    add(this.wall, full, look(FULL_VERT, WALL_FRAG));
    add(this.scene, full, look(FULL_VERT, SHOW_FRAG));
    add(this.scene, this.rods.quads, look(ROD_VERT, ROD_FRAG, 1));
    add(this.scene, this.behind.quads, look(BEAD_VERT, BEAD_FRAG, 1));
    add(this.scene, this.beads.quads, look(BEAD_VERT, BEAD_FRAG, 1));
    add(this.scene, this.behind.quads, look(BEAD_VERT, BEAD_FRAG));
    add(this.scene, this.rods.quads, look(ROD_VERT, ROD_FRAG));
    add(this.scene, this.beads.quads, look(BEAD_VERT, BEAD_FRAG));
  }

  private instances(names: Record<string, number>, most: number) {
    const quads = new THREE.InstancedBufferGeometry();
    quads.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3)).setIndex([0, 1, 2, 1, 3, 2]);
    const rows = Object.entries(names).map(([name, size]) => {
      const row = new THREE.InstancedBufferAttribute(new Float32Array(most * size), size).setUsage(THREE.DynamicDrawUsage);
      quads.setAttribute(name, row);
      return row;
    });
    return { quads, rows };
  }

  resize(width: number, height: number) {
    const { ratio } = this.pace;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(width, height, false);
    this.uniforms.uRes.value.set(width, height);
    this.uniforms.uRatio.value = ratio;
    this.target.setSize(Math.floor(width * ratio), Math.floor(height * ratio));
    this.renderer.setRenderTarget(this.target);
    this.renderer.render(this.wall, this.camera);
    this.renderer.setRenderTarget(null);
  }

  /** The columns of notes there are, and which of them are the key note. */
  score(tonics: boolean[]) {
    this.uniforms.uColumns.value = tonics.length;
    tonics.forEach((t, i) => (this.uniforms.uTonic.value[i] = +t));
  }

  draw(dt: number, rods: RodLook[], behind: BeadLook[], beads: BeadLook[], glow: ArrayLike<number>) {
    for (let i = 0; i < COLUMNS; i++) this.uniforms.uGlow.value[i] = glow[i] ?? 0;
    const fill = ({ quads, rows }: typeof this.rods, count: number, put: (i: number) => number[][]) => {
      for (let i = 0; i < count; i++) put(i).forEach((v, k) => rows[k].array.set(v, i * rows[k].itemSize));
      for (const row of rows) row.needsUpdate = true;
      quads.instanceCount = count;
    };
    fill(this.rods, Math.min(RODS, rods.length), (i) => {
      const { ax, ay, bx, by, hand, swing, turn } = rods[i];
      return [[ax, ay, bx, by], [THICK, hand, swing, turn]];
    });
    for (const [to, some] of [[this.behind, behind], [this.beads, beads]] as const)
      fill(to, Math.min(BEADS, some.length), (i) => {
        const { x, y, r, there, colour, kind } = some[i];
        return [[x, y, r, there], [...colour, kind]];
      });
    // Before drawing, since it wipes the canvas.
    if (this.pace.step(dt)) this.resize(this.uniforms.uRes.value.x, this.uniforms.uRes.value.y);
    this.renderer.render(this.scene, this.camera);
  }
}
