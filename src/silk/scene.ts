import * as THREE from 'three';
import { narrow } from '../device';
import { Pace } from '../pace';
import type { Cloth } from './cloth';
import { LIGHTS, SILK_FRAG, SILK_VERT } from './shaders';

/** A chord that sounds, as light in the cloth: where it is held, how loud and how open. */
export interface Light { u: number; v: number; level: number; open: number }

/** Draws the cloth. Holds no musical state. */
export class Scene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.Camera();
  private readonly pace = new Pace(narrow);
  private readonly sheet: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly uniforms = {
    uCloth: { value: null as THREE.DataTexture | null }, uRes: { value: new THREE.Vector2(1, 1) }, uGrid: { value: new THREE.Vector2(2, 2) },
    uSpan: { value: new THREE.Vector2(1, 1) }, uBefore: { value: new THREE.Vector2() }, uSlack: { value: new THREE.Vector2(1, 1) }, uDeep: { value: 1000 }, uBands: { value: 5 }, uTime: { value: 0 }, uFront: { value: 0 }, uGust: { value: 0 }, uCell: { value: 20 }, uHover: { value: -1 },
    uLights: { value: Array.from({ length: LIGHTS }, () => new THREE.Vector4()) }, uTonic: { value: new Float32Array(16) },
  };

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance', antialias: true });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // Colours in the shader are already display values.
    this.renderer.setClearColor('#1d0a18');
    const look = new THREE.ShaderMaterial({ vertexShader: SILK_VERT, fragmentShader: SILK_FRAG, uniforms: this.uniforms, glslVersion: THREE.GLSL3, side: THREE.DoubleSide });
    this.sheet = new THREE.Mesh(new THREE.PlaneGeometry(), look);
    this.sheet.frustumCulled = false;
    this.scene.add(this.sheet);
  }

  resize(width: number, height: number) {
    this.renderer.setPixelRatio(this.pace.ratio);
    this.renderer.setSize(width, height, false);
    this.uniforms.uRes.value.set(width, height);
  }

  private fit(cloth: Cloth) {
    const { uniforms: u } = this;
    u.uCloth.value?.dispose();
    u.uCloth.value = new THREE.DataTexture(cloth.at, cloth.cols, cloth.rows, THREE.RGBAFormat, THREE.FloatType);
    u.uGrid.value.set(cloth.cols, cloth.rows);
    const fine = narrow ? 2 : 3;
    const [nx, ny] = [(cloth.cols - 1) * fine, (cloth.rows - 1) * fine];
    const g = new THREE.PlaneGeometry(1, 1, nx, ny);
    // From the top left, 0 to 1, like the cloth.
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setXY(i, p.getX(i) + 0.5, 0.5 - p.getY(i));
    this.sheet.geometry.dispose();
    this.sheet.geometry = g;
  }

  draw(dt: number, time: number, cloth: Cloth, lights: Light[], tonic: boolean[], front: number, gust: number, hover: number | undefined) {
    const { uniforms: u } = this;
    if (u.uCloth.value?.image.data !== cloth.at) this.fit(cloth);
    u.uCloth.value!.needsUpdate = true;
    u.uTime.value = time % 100;
    u.uSpan.value.copy(cloth.span);
    u.uBefore.value.copy(cloth.before);
    u.uSlack.value.copy(cloth.slackness);
    u.uCell.value = cloth.cell;
    u.uBands.value = tonic.length;
    u.uFront.value = front;
    u.uGust.value += (gust - u.uGust.value) * Math.min(1, dt * 2);
    u.uHover.value = hover ?? -1;
    tonic.forEach((on, i) => (u.uTonic.value[i] = +on));
    u.uLights.value.forEach((v, i) => (lights[i] ? v.set(lights[i].u, lights[i].v, lights[i].level, lights[i].open) : v.setZ(0)));
    // Before drawing, since it wipes the canvas.
    if (this.pace.step(dt)) this.resize(u.uRes.value.x, u.uRes.value.y);
    this.renderer.render(this.scene, this.camera);
  }
}
