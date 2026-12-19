import { GRID_X, GRID_Y } from './sway';
import { GLSL as VIEW } from './view';

/** Shared by every blade and seed head, so they all bend as one. */
const COMMON = /* glsl */ `
precision highp float;
uniform vec2 uRes;      // window size in pixels
uniform float uTime;    // wind time, the same clock the sound uses
uniform float uWind;
uniform float uCalm;    // 1 normally, lower when the viewer prefers less motion
uniform highp sampler2D uState; // sway grid: lean across, lean away, glow, trodden
${VIEW}

// Same formula as gust.ts.
float gust(vec2 p, float t) {
  float front = 0.5 + 0.5 * sin(6.2832 * (p.x * 0.75 + p.y * 0.45 - t * 0.085));
  float second = 0.5 + 0.5 * sin(6.2832 * (p.x * 1.5 - p.y * 1.1 - t * 0.131) + 1.3);
  float weather = 0.62 + 0.38 * sin(t * 0.071 + 0.6);
  return (front * front * front * 0.75 + second * second * 0.25) * weather;
}

vec4 cell(ivec2 c) { return texelFetch(uState, clamp(c, ivec2(0), ivec2(${GRID_X - 1}, ${GRID_Y - 1})), 0); }
vec4 state(vec2 p) {
  vec2 g = p * vec2(${GRID_X}.0, ${GRID_Y}.0) - 0.5;
  ivec2 c = ivec2(floor(g));
  vec2 f = fract(g);
  return mix(mix(cell(c), cell(c + ivec2(1, 0)), f.x), mix(cell(c + ivec2(0, 1)), cell(c + ivec2(1, 1)), f.x), f.y);
}

// Which way a blade leans, as an angle from upright in each direction over the ground.
vec2 leanOf(vec2 at, vec2 own, float phase, vec4 st, out float g) {
  g = gust(at, uTime) * uWind;
  float flutter = sin(uTime * (1.9 + phase) + phase * 40.0 + at.x * 11.0 + at.y * 7.0) * (0.03 + 0.13 * g);
  vec2 wind = uCalm * (g * vec2(0.95, 0.5) + flutter * vec2(0.9, 0.5));
  return own * (1.0 - 0.6 * st.a) + wind * (1.0 - 0.7 * st.a) + st.xy;
}

// A blade is an arc of constant length in the plane it leans in, then tilted into view.
vec2 arc(float s, vec2 lean, out vec2 tangent) {
  float a = max(length(lean), 0.002);
  vec2 dir = lean / a;
  float side = (1.0 - cos(a * s)) / a;
  float up = sin(a * s) / a;
  tangent = normalize(vec2(sin(a * s) * dir.x, cos(a * s) * UP + sin(a * s) * dir.y * AWAY) + vec2(0.0, 1e-4));
  return vec2(side * dir.x, up * UP + side * dir.y * AWAY);
}

vec3 sky(vec2 uv) {
  vec3 c = mix(vec3(0.93, 0.85, 0.67), vec3(0.80, 0.80, 0.70), smoothstep(0.62, 0.86, uv.y));
  c = mix(c, vec3(0.62, 0.68, 0.655), smoothstep(0.80, 1.06, uv.y));
  vec2 d = (uv - vec2(0.70, 0.80)) * vec2(1.0, 1.3);
  return c + vec3(0.12, 0.09, 0.03) * exp(-dot(d, d) * 9.0);
}

// Low sun beyond the field: strongest towards it, and through thin tips.
float sunAt(vec2 uv) {
  vec2 d = (uv - vec2(0.70, 0.86)) * vec2(1.0, 1.05);
  return exp(-dot(d, d) * 3.2);
}
vec3 distant(vec3 c, vec2 uv, float y) { return mix(c, sky(vec2(uv.x, 0.66)), 0.6 * smoothstep(0.1, 1.05, y) + 0.36 * smoothstep(1.0, 1.36, y)); }
`;

export const SKY_VERT = /* glsl */ `
out vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

export const SKY_FRAG = /* glsl */ `
${COMMON}
in vec2 vUv;
out vec4 color;
void main() {
  vec3 ground = mix(vec3(0.085, 0.10, 0.06), vec3(0.34, 0.35, 0.22), smoothstep(0.0, soil(1.0), vUv.y));
  ground = mix(ground, sky(vec2(vUv.x, 0.66)) * 0.93, smoothstep(soil(0.75), soil(1.3), vUv.y));
  float edge = soil(1.3) + 0.006 * sin(vUv.x * 19.0) + 0.004 * sin(vUv.x * 47.0);
  color = vec4(mix(ground, sky(vUv), smoothstep(edge - 0.02, edge + 0.07, vUv.y)), 1.0);
}
`;

export const BLADE_VERT = /* glsl */ `
${COMMON}
in vec4 aRoot;  // place on the field, length, half width in px
in vec4 aLook;  // own lean across and away, phase, hue
in float aHeart;
out vec2 vAt;
out vec3 vLook; // depth, hue, heart
out vec3 vLive; // glow, gust, trodden
out vec2 vUv;
void main() {
  float s = position.y;
  vec4 st = state(aRoot.xy);
  float g;
  vec2 lean = leanOf(aRoot.xy, aLook.xy, aLook.z, st, g);
  vec2 tangent;
  float near = scaleAt(aRoot.y);
  vec2 p = arc(s, lean, tangent) * aRoot.z * BLADE * near * uRes.y;
  float width = aRoot.w * near * (0.6 + 0.4 * smoothstep(0.0, 0.3, s)) * pow(1.0 - s, 0.6) + 0.35 * (1.0 - s);
  p += vec2(tangent.y, -tangent.x) * position.x * width;
  p += vec2(aRoot.x, soil(aRoot.y)) * uRes;
  vAt = vec2(position.x, s);
  vLook = vec3(aRoot.y, aLook.w, aHeart);
  vLive = vec3(st.b, g, st.a);
  vUv = p / uRes;
  gl_Position = vec4(vUv * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const BLADE_FRAG = /* glsl */ `
${COMMON}
in vec2 vAt;
in vec3 vLook;
in vec3 vLive;
in vec2 vUv;
out vec4 color;
void main() {
  float s = vAt.y;
  float hue = vLook.y;
  float heart = vLook.z;
  float edge = abs(vAt.x);
  vec3 root = vec3(0.075, 0.092, 0.055);
  vec3 stem = mix(vec3(0.155, 0.215, 0.10), vec3(0.25, 0.27, 0.125), hue);
  vec3 tip = mix(vec3(0.35, 0.43, 0.185), vec3(0.60, 0.55, 0.29), hue * 0.55 + heart * 0.45);
  vec3 c = mix(root, stem, smoothstep(0.02, 0.5, s));
  c = mix(c, tip, smoothstep(0.35, 1.0, s));

  // Wind turns the pale undersides up, so gusts show as light running over the field.
  c += vec3(0.20, 0.20, 0.13) * vLive.y * smoothstep(0.25, 0.9, s);
  c = mix(c, mix(vec3(0.42, 0.40, 0.22), vec3(0.80, 0.75, 0.50), s), 0.8 * vLive.z * smoothstep(0.05, 0.5, s));
  c += vec3(0.34, 0.27, 0.09) * sunAt(vUv) * smoothstep(0.3, 1.0, s) * (0.4 + 0.6 * edge);
  c *= 0.84 + 0.16 * edge + 0.10 * step(0.0, vAt.x);
  c = distant(c, vUv, vLook.x);

  // A sounding blade lets the light through.
  vec3 lit = mix(vec3(0.86, 0.68, 0.18), vec3(1.0, 0.95, 0.72), smoothstep(0.15, 0.8, s));
  c = mix(c, lit, min(1.0, vLive.x * 1.25) * smoothstep(0.04, 0.4, s) * (0.62 + 0.38 * heart));

  float soft = 1.0 - smoothstep(1.0 - min(0.9, fwidth(vAt.x) * 1.5), 1.0, edge);
  color = vec4(c, soft);
}
`;

export const HEAD_VERT = /* glsl */ `
${COMMON}
in vec4 aRoot;
in vec4 aLook;
in vec4 aSeed;  // place along the blade, side, size in px, 1 for the key note
out vec2 vAt;
out vec2 vUv;
out vec4 vLook; // depth, hue, key note, glow
void main() {
  vec4 st = state(aRoot.xy);
  float g;
  vec2 lean = leanOf(aRoot.xy, aLook.xy, aLook.z, st, g);
  vec2 t;
  float near = scaleAt(aRoot.y);
  vec2 p = arc(aSeed.x, lean, t) * aRoot.z * BLADE * near * uRes.y;
  float turn = atan(t.x, t.y) + aSeed.y * (0.42 + 0.12 * sin(uTime * 3.0 + aSeed.x * 30.0 + aLook.z * 20.0) * uCalm);
  vec2 along = vec2(sin(turn), cos(turn));
  vec2 local = vec2(position.x * 0.28, position.y + 0.8) * aSeed.z * near;
  p += along * local.y + vec2(along.y, -along.x) * local.x;
  p += vec2(aRoot.x, soil(aRoot.y)) * uRes;
  vAt = position.xy;
  vUv = p / uRes;
  vLook = vec4(aRoot.y, aLook.w, aSeed.w, st.b);
  gl_Position = vec4(vUv * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const HEAD_FRAG = /* glsl */ `
${COMMON}
in vec2 vAt;
in vec2 vUv;
in vec4 vLook;
out vec4 color;
void main() {
  float r = length(vAt);
  if (r > 1.0) discard;
  float up = vAt.y * 0.5 + 0.5;
  vec3 rose = mix(vec3(0.46, 0.25, 0.28), vec3(0.76, 0.50, 0.46), 0.35 * vLook.y + 0.65 * up);
  vec3 cream = mix(vec3(0.66, 0.54, 0.36), vec3(0.97, 0.90, 0.72), up);
  vec3 c = mix(rose, cream, vLook.z);
  c += vec3(0.20, 0.14, 0.07) * sunAt(vUv);
  c = distant(c, vUv, vLook.x * 0.8);
  c = mix(c, vec3(1.0, 0.95, 0.78), min(1.0, vLook.w * 1.1));
  color = vec4(c, (1.0 - smoothstep(0.65, 1.0, r)) * 0.95);
}
`;

export const SEED_VERT = /* glsl */ `
uniform vec2 uRes;
uniform float uRatio;
in vec2 aFade; // opacity, size
out float vFade;
void main() {
  vFade = aFade.x;
  gl_Position = vec4(position.xy / uRes * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = aFade.y * uRatio;
}
`;

export const SEED_FRAG = /* glsl */ `
precision highp float;
in float vFade;
out vec4 color;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = length(p);
  float core = 1.0 - smoothstep(0.12, 0.3, r);
  float a = atan(p.y, p.x);
  float down = (1.0 - smoothstep(0.5, 1.0, r)) * (0.16 + 0.34 * pow(abs(sin(a * 4.5)), 8.0));
  color = vec4(1.0, 0.95, 0.82, max(core, down) * vFade);
}
`;
