import { INKS } from './water';

/** Rings on the water at once. */
export const RINGS = 10;

export const FULL_VERT = /* glsl */ `
out vec2 vUv;
void main() { vUv = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }
`;

const COMMON = /* glsl */ `
precision highp float;
float sq(float x) { return x * x; }
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(.1031, .103, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
`;

/** Smooths the coarse flow, and gives moving water the small curls the coarse one cannot hold. Down the screen is down in the flow, and up in textures. */
export const FLOW_FRAG = /* glsl */ `
${COMMON}
uniform highp sampler2D uFlow;
uniform vec2 uGrid;
uniform float uTime;
in vec2 vUv;
out vec4 flow;
vec4 weights(float t) { float s = 1. - t; return vec4(s * s * s, 3. * t * t * t - 6. * t * t + 4., 3. * s * s * s - 6. * s * s + 4., t * t * t) / 6.; }
void main() {
  vec2 at = vec2(vUv.x, 1. - vUv.y) * uGrid;
  vec2 g = at - .5, cell = floor(g), f = g - cell;
  vec4 wx = weights(f.x), wy = weights(f.y);
  vec2 v = vec2(0.);
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++)
    v += texelFetch(uFlow, ivec2(clamp(cell + vec2(i, j) - 1., vec2(0.), uGrid - 1.)), 0).xy * wx[i] * wy[j];
  float fast = length(v);
  // The curl of a field of noise neither gathers the ink nor thins it.
  vec2 q = at * .42 + vec2(uTime * .13, -uTime * .1), e = vec2(.08, 0.);
  vec2 curl = vec2(noise(q + e.yx) - noise(q - e.yx), noise(q - e.xy) - noise(q + e.xy)) / .16;
  q = at * 1.1 + vec2(-uTime * .2, uTime * .17);
  curl += .5 * vec2(noise(q + e.yx) - noise(q - e.yx), noise(q - e.xy) - noise(q + e.xy)) / .16;
  flow = vec4(v + curl * min(5., .035 + fast * .16), 0., 1.);
}
`;

const DYE = /* glsl */ `
layout(location = 0) out vec4 a;
layout(location = 1) out vec4 b;
`;

/** Carries the colour along. A sharp reading, so that threads of ink stay thin. */
export const CARRY_FRAG = /* glsl */ `
${COMMON}
${DYE}
uniform sampler2D uA, uB, uSmooth;
uniform vec2 uGrid, uSize;
uniform float uDt;
uniform vec4 uKeepA, uKeepB;
// Drops welling up: where in cells, how wide, how quickly.
uniform vec4 uWells[${RINGS}];
in vec2 vUv;
vec4 sharp(sampler2D t, vec2 uv) {
  vec2 p = uv * uSize, c = floor(p - .5) + .5, f = p - c;
  vec2 w0 = f * (-.5 + f * (1. - .5 * f)), w1 = 1. + f * f * (-2.5 + 1.5 * f), w2 = f * (.5 + f * (2. - 1.5 * f)), w3 = f * f * (-.5 + .5 * f);
  vec2 w = w1 + w2, m = (c + w2 / w) / uSize, l = (c - 1.) / uSize, h = (c + 2.) / uSize;
  vec4 mid = texture(t, m);
  vec4 s = texture(t, vec2(m.x, l.y)) * w.x * w0.y + texture(t, vec2(l.x, m.y)) * w0.x * w.y + mid * w.x * w.y
         + texture(t, vec2(h.x, m.y)) * w3.x * w.y + texture(t, vec2(m.x, h.y)) * w.x * w3.y;
  s /= w.x * w0.y + w0.x * w.y + w.x * w.y + w3.x * w.y + w.x * w3.y;
  // Never outside what is there, or it would ring.
  vec2 o = 1. / uSize;
  vec2 k = c / uSize;
  vec4 p0 = texture(t, k), p1 = texture(t, k + vec2(o.x, 0.)), p2 = texture(t, k + vec2(0., o.y)), p3 = texture(t, k + o);
  return clamp(s, min(min(p0, p1), min(p2, p3)), max(max(p0, p1), max(p2, p3)));
}
vec2 along(vec2 uv) { vec2 v = texture(uSmooth, uv).xy / uGrid; return vec2(v.x, -v.y); }
void main() {
  vec2 from = vUv - along(vUv - along(vUv) * uDt * .5) * uDt;
  // What comes up from below is clear.
  vec2 at = vec2(vUv.x, 1. - vUv.y) * uGrid;
  float clear = 0.;
  for (int i = 0; i < ${RINGS}; i++) clear += uWells[i].w * exp(-dot(at - uWells[i].xy, at - uWells[i].xy) / sq(uWells[i].z));
  float keep = exp(-clear * uDt);
  a = sharp(uA, from) * uKeepA * keep;
  b = sharp(uB, from) * uKeepB * keep;
}
`;

/** Specks of ink put their colour back where they are, so that the picture never fades and always shows what is heard. */
export const SPECK_VERT = /* glsl */ `
precision highp float;
uniform vec2 uGrid;
uniform float uDot;
// Where it is, which ink it is, and how much colour to add.
in vec4 aSpeck;
flat out float vInk;
flat out float vMuch;
void main() {
  vInk = aSpeck.z;
  vMuch = aSpeck.w;
  vec2 p = aSpeck.xy / uGrid * 2. - 1.;
  gl_Position = vec4(p.x, -p.y, 0., 1.);
  gl_PointSize = uDot;
}
`;
export const SPECK_FRAG = /* glsl */ `
${COMMON}
${DYE}
flat in float vInk;
flat in float vMuch;
void main() {
  vec2 p = gl_PointCoord * 2. - 1.;
  float c = vMuch * sq(max(0., 1. - dot(p, p)));
  vec4 i = vec4(0., 1., 2., 3.);
  a = c * vec4(equal(i, vec4(vInk)));
  b = c * vec4(equal(i + 4., vec4(vInk)));
}
`;

/** A white dish of water on a table, lit from above and one side, and the ink in it. */
export const DISH_FRAG = /* glsl */ `
${COMMON}
uniform sampler2D uA, uB, uSmooth;
uniform vec2 uRes, uGrid, uSize;
uniform float uTime;
// What each ink takes out of the light, and how much it is lit up: by its sound, or by being pointed at.
uniform vec3 uTake[${INKS}];
uniform float uLit[${INKS}];
// Rings: where in pixels, how far they have come, how strong they are.
uniform vec4 uRings[${RINGS}];
in vec2 vUv;
out vec4 colour;

float surface(vec2 p) {
  // Long swells from all sides, bent by one another. Noise from a grid would show the grid in the light below.
  float h = 0.;
  vec2 q = p / 150.;
  for (int i = 0; i < 5; i++) {
    float a = float(i) * 2.4 + .5;
    vec2 d = vec2(cos(a), sin(a));
    float s = dot(q, d) * (1. + float(i) * .37) + uTime * (.32 + .07 * float(i));
    h += sin(s) / (1. + float(i) * .6);
    q += d.yx * vec2(1., -1.) * cos(s) * .42;
  }
  h *= .62;
  for (int i = 0; i < ${RINGS}; i++) {
    float d = length(p - uRings[i].xy) - uRings[i].z;
    h += uRings[i].w * .38 * cos(d * .15) * exp(-sq(d / 30.)) * smoothstep(0., 40., uRings[i].z);
  }
  return h;
}
vec3 taken(vec2 uv, out float thick, out float lit) {
  vec4 a = max(vec4(0.), texture(uA, uv)), b = max(vec4(0.), texture(uB, uv));
  vec3 t = vec3(0.);
  thick = lit = 0.;
  for (int i = 0; i < 4; i++) {
    t += a[i] * uTake[i] + b[i] * uTake[i + 4];
    thick += a[i] + b[i];
    lit += a[i] * uLit[i] + b[i] * uLit[i + 4];
  }
  lit /= thick + .02;
  return t;
}
void main() {
  vec2 p = vec2(vUv.x, 1. - vUv.y) * uRes;
  vec2 e = vec2(2., 0.);
  float h = surface(p);
  vec2 slope = vec2(surface(p + e.xy) - h, surface(p + e.yx) - h) / 2.;
  vec2 uv = vUv + vec2(-slope.x, slope.y) * 34. / uRes;
  float thick, lit, t0, l0;
  vec3 take = taken(uv, thick, lit);
  // Ink hangs a little above the bottom, and its shadow falls beside it.
  vec3 shade = taken(uv + vec2(-5., 8.) / uRes, t0, l0);

  vec2 at = vUv - .5;
  float wide = uRes.x / uRes.y;
  vec3 dish = mix(vec3(.985, .985, .97), vec3(.80, .845, .875), smoothstep(.15, 1.05, length(at * vec2(min(wide, 1.35), 1.2) - vec2(-.14, .16))));
  // Light gathered by the surface plays on the bottom.
  float bend = surface(p + vec2(7., 0.)) + surface(p - vec2(7., 0.)) + surface(p + vec2(0., 7.)) + surface(p - vec2(0., 7.)) - 4. * h;
  dish *= 1. - .15 * tanh(bend * 4.5);
  dish *= exp(-shade * .22);

  // Thin ink is clear and bright, and thick ink dark.
  vec3 c = dish * exp(-take * 1.35 / (1. + .42 * thick));
  // Its upper side catches a little light, which gives it body.
  vec2 o = 1.5 / uSize;
  float tx, ty, l;
  taken(uv + vec2(o.x, 0.), tx, l);
  taken(uv + vec2(0., o.y), ty, l);
  vec2 lean = vec2(tx - thick, ty - thick);
  float relief = clamp(dot(lean, normalize(vec2(1., -1.))) * 1.5, -1., 1.);
  c *= 1. + relief * .20 * smoothstep(.02, .5, thick);
  vec3 tint = exp(-take / (thick + .05) * .8);
  c += tint * lit * .30 * smoothstep(.03, .9, thick) * (1. - c);
  // The window, in the water's skin.
  vec3 n = normalize(vec3(-slope * 1.9, 1.));
  float glint = pow(max(0., dot(n, normalize(vec3(-.34, -.42, 1.)))), 260.);
  c += vec3(1., .99, .96) * glint * .30;
  c = mix(c, vec3(.93, .95, .96), .06 * smoothstep(.0, 1., -at.x + at.y + .2));
  colour = vec4(c + (hash(gl_FragCoord.xy) - .5) / 255., 1.);
}
`;
