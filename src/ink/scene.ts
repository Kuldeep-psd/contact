import * as THREE from 'three';
import { narrow } from '../device';
import { Pace } from '../pace';
import { view } from '../stage';
import { CARRY_FRAG, DISH_FRAG, FLOW_FRAG, FULL_VERT, RINGS, SPECK_FRAG, SPECK_VERT } from './shaders';
import { INKS, SPECKS, type Water } from './water';

/** A ring running out over the water: where it began and how far it has come, in pixels, and how strong it still is. */
export interface Ring { x: number; y: number; far: number; force: number }

/** How much colour a new speck brings. */
const FRESH = 0.085;
/** Seconds in which the colour is renewed where its specks are. Long, so that the threads drawn by stirring last. */
const RENEW = 16;
/** Pixels of the longer side of the picture of the ink. */
const FINE = narrow ? 760 : 1400;

/** Draws the dish, the water and the ink. Holds no musical state. */
export class Scene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly camera = new THREE.Camera();
  private readonly pace = new Pace(narrow);
  private readonly full = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  private readonly specks: THREE.Points;
  private readonly places = new THREE.BufferAttribute(new Float32Array(INKS * SPECKS * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private readonly smooth = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  private readonly dye = [0, 1].map(() => new THREE.WebGLRenderTarget(1, 1, { count: 2, type: THREE.HalfFloatType, depthBuffer: false }));
  private flow = new THREE.DataTexture(new Float32Array(2), 1, 1, THREE.RGFormat, THREE.FloatType);
  private readonly uniforms = {
    uRes: { value: new THREE.Vector2(1, 1) }, uGrid: { value: new THREE.Vector2(1, 1) }, uSize: { value: new THREE.Vector2(1, 1) },
    uTime: { value: 0 }, uDt: { value: 0 }, uDot: { value: 1 },
    uFlow: { value: this.flow }, uSmooth: { value: this.smooth.texture }, uA: { value: null as THREE.Texture | null }, uB: { value: null as THREE.Texture | null },
    uKeepA: { value: new THREE.Vector4() }, uKeepB: { value: new THREE.Vector4() },
    uWells: { value: Array.from({ length: RINGS }, () => new THREE.Vector4(0, 0, 1, 0)) }, uRings: { value: Array.from({ length: RINGS }, () => new THREE.Vector4()) },
    uTake: { value: Array.from({ length: INKS }, () => new THREE.Vector3()) }, uLit: { value: new Float32Array(INKS) },
  };
  private readonly passes;

  constructor(canvas: HTMLCanvasElement, colours: [number, number, number][]) {
    this.renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // Colours in the shaders are already display values.
    this.renderer.autoClear = false;
    this.renderer.setClearColor(0, 0); // One of the inks is kept where the alpha would be.
    const pass = (fragmentShader: string, vertexShader = FULL_VERT, more: object = {}) =>
      new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms: this.uniforms, glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, blending: THREE.NoBlending, ...more });
    this.passes = { flow: pass(FLOW_FRAG), carry: pass(CARRY_FRAG), dish: pass(DISH_FRAG) };
    const points = new THREE.BufferGeometry();
    points.setAttribute('position', new THREE.BufferAttribute(new Float32Array(INKS * SPECKS * 3), 3));
    points.setAttribute('aSpeck', this.places);
    this.specks = new THREE.Points(points, pass(SPECK_FRAG, SPECK_VERT, { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor }));
    this.full.frustumCulled = this.specks.frustumCulled = false;
    // What is taken out of white light to leave this colour.
    colours.forEach((c, i) => this.uniforms.uTake.value[i].fromArray(c.map((v) => -Math.log(Math.max(0.012, v)))));
  }

  resize(width: number, height: number, water: Water) {
    const u = this.uniforms;
    this.renderer.setPixelRatio(this.pace.ratio);
    this.renderer.setSize(view.width, view.height, false);
    u.uRes.value.set(width, height);
    u.uGrid.value.set(water.width, water.height);
    if (this.flow.image.width !== water.width || this.flow.image.height !== water.height) {
      this.flow.dispose();
      this.flow = u.uFlow.value = new THREE.DataTexture(water.flow, water.width, water.height, THREE.RGFormat, THREE.FloatType);
      this.smooth.setSize(water.width * 3, water.height * 3);
    }
    const scale = FINE / Math.max(width, height);
    const [w, h] = [Math.round(width * scale), Math.round(height * scale)];
    if (u.uSize.value.x === w && u.uSize.value.y === h) return;
    u.uSize.value.set(w, h);
    // As wide as three cells, so that neighbours run together.
    u.uDot.value = (w / water.width) * 3;
    for (const d of this.dye) {
      d.setSize(w, h);
      this.renderer.setRenderTarget(d);
      this.renderer.clear();
    }
    // Drawn afresh from where its specks are.
    for (const ink of water.inks) ink.shown = 0;
  }

  private run(material: THREE.Material, to: THREE.WebGLRenderTarget | null) {
    this.full.material = material;
    this.renderer.setRenderTarget(to);
    this.renderer.render(this.full, this.camera);
  }

  /** `keep` is how much of each ink's picture stays, 1 while it is there; `lit` is how much each glows. */
  draw(dt: number, time: number, water: Water, rings: Ring[], keep: ArrayLike<number>, lit: ArrayLike<number>) {
    const u = this.uniforms;
    if (this.pace.step(dt)) this.resize(u.uRes.value.x, u.uRes.value.y, water);
    u.uTime.value = time % 1000;
    u.uDt.value = Math.min(dt, 0.05);
    this.flow.image.data = water.flow as Float32Array<ArrayBuffer>;
    this.flow.needsUpdate = true;
    const renewed = 1 - Math.exp(-dt / RENEW);
    const k = Array.from({ length: INKS }, (_, i) => (water.inks[i].anew ? 0 : (water.inks[i].count ? 1 - renewed : 1) * Math.exp(-(1 - keep[i]) * dt * 5)));
    u.uKeepA.value.set(k[0], k[1], k[2], k[3]);
    u.uKeepB.value.set(k[4], k[5], k[6], k[7]);
    u.uWells.value.forEach((v, i) => {
      const s = water.wells[water.wells.length - 1 - i];
      if (s) v.set(s.x, s.y, s.wide, s.clear ? 9 * Math.max(0, 1 - s.age / 0.5) : 0);
      else v.w = 0;
    });
    u.uRings.value.forEach((v, i) => {
      const r = rings[i];
      if (r) v.set(r.x, r.y, r.far, r.force);
      else v.w = 0;
    });
    for (let i = 0; i < INKS; i++) u.uLit.value[i] = lit[i];

    this.run(this.passes.flow, this.smooth);
    const [from, to] = this.dye;
    [u.uA.value, u.uB.value] = from.textures;
    this.run(this.passes.carry, to);
    let n = 0;
    const { array } = this.places;
    water.inks.forEach((ink, i) => {
      for (let s = 0; s < ink.count; s++) array.set([ink.x[s], ink.y[s], i, s < ink.shown ? FRESH * renewed : FRESH], n++ * 4);
      ink.shown = ink.count;
      ink.anew = false;
    });
    if (n) {
      this.places.clearUpdateRanges();
      this.places.addUpdateRange(0, n * 4);
      this.places.needsUpdate = true;
      this.specks.geometry.setDrawRange(0, n);
      this.renderer.render(this.specks, this.camera);
    }
    [u.uA.value, u.uB.value] = to.textures;
    this.run(this.passes.dish, null);
    this.dye.reverse();
  }
}
