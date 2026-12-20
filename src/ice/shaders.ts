/** Waves drawn at once, and hands. */
export const WAVES = 8;
export const HANDS = 4;

/** Everything is in units of the stage, from its top left. The view may go on past its edges. */
const SHARED = /* glsl */ `
// Not pow(x, 2.), which is undefined below 0.
float sq(float x) { return x * x; }
precision highp float;
// The size of the view, where its top left corner is, and the pixels for each unit.
uniform vec2 uRes;
uniform vec2 uFrom;
uniform float uTime;
uniform float uRatio;
// Where each wave began, how far it has come and how strong it still is.
uniform vec4 uWaves[${WAVES}];
// Where each hand is, whether it is on ice (1) or in water (-1), and how fast it moves.
uniform vec4 uHands[${HANDS}];
uniform sampler2D uGrain;

// The slope of the water here, from every wave passing: one clear ring with a few faint ones behind it.
vec2 ripple(vec2 p) {
  vec2 slope = vec2(0.);
  for (int i = 0; i < ${WAVES}; i++) {
    vec4 w = uWaves[i];
    if (w.w <= 0.) continue;
    vec2 d = p - w.xy;
    float far = length(d);
    float x = far - w.z;
    float lead = exp(-x * x / 90.) * cos(x * .26);
    float wake = x < 0. ? .3 * exp(x / 46.) * sin(x * .2) * smoothstep(0., -22., x) : 0.;
    slope += d / max(far, 1.) * (lead + wake) * w.w;
  }
  return slope;
}
// Breaks up the bands that dark gradients otherwise show.
vec3 dither(vec3 c) { return c + (texture(uGrain, gl_FragCoord.xy / 256.).a - .5) / 160.; }
const vec3 SUN = vec3(1., .8, .58);
const vec2 LIGHT = vec2(-.6, -.8);
`;

export const WATER_VERT = /* glsl */ `
void main() { gl_Position = vec4(position.xy, 0., 1.); }
`;

export const WATER_FRAG = /* glsl */ `
${SHARED}
out vec4 colour;
void main() {
  vec2 u = vec2(gl_FragCoord.x, uRes.y * uRatio - gl_FragCoord.y) / uRatio / uRes;
  vec2 p = u * uRes + uFrom;
  vec2 s = ripple(p);
  // Still water holds a dim sky. Waves bend it.
  vec2 q = u + s * .035;
  float cloud = texture(uGrain, q * .5 + uTime * vec2(.0022, .0013)).r * .6 + texture(uGrain, q * 1.3 - uTime * vec2(.0018, .0025)).g * .4;
  vec3 c = mix(vec3(.008, .036, .052), vec3(.028, .105, .138), smoothstep(.3, .75, cloud) * .7 + .3 * (1. - q.y));
  // A low sun, off the top left corner.
  float sun = exp(-length((q - vec2(.1, -.12)) * vec2(1., .8)) * 3.1);
  c += sun * vec3(.27, .255, .25) * (.7 + .6 * cloud);
  // Lit most on the side facing the sun, but a ring is a whole ring.
  float lit = dot(s, LIGHT) * .8 + length(s) * .35;
  c += max(lit, 0.) * mix(vec3(.3, .58, .62), SUN * .8, min(1., sun * 2.2)) * 1.25;
  c *= 1. + min(lit, 0.) * .7;
  for (int i = 0; i < ${HANDS}; i++) {
    vec4 h = uHands[i];
    if (h.z < -.5) {
      float d = length(p - h.xy);
      c += vec3(.16, .34, .37) * exp(-sq((d - 27.) / 5.)) * (.35 + .4 * h.w);
    }
  }
  colour = vec4(dither(c), 1.);
}
`;

/** Half the box a sheet is drawn in: the sheet, and room for its glow and shadow to fade out. */
const BOX = /* glsl */ `float box(float r) { return r * 1.65 + 34.; }`;

export const ICE_VERT = /* glsl */ `
${BOX}
uniform vec2 uRes;
uniform vec2 uFrom;
// Place, size, turn. The sides: facing and distance. Levels of the five partials, then how formed the figure is,
// how lit it is, how loud. Lean, seed, whether it is the key note.
in vec4 aPlace, aNxA, aNxB, aNyA, aNyB, aHA, aHB, aLevel, aMore, aLook;
out vec2 vAt;
flat out vec4 vPlace, nxA, nxB, nyA, nyB, hA, hB, vLevel, vMore, vLook;
void main() {
  vAt = position.xy * box(aPlace.z);
  vPlace = aPlace; nxA = aNxA; nxB = aNxB; nyA = aNyA; nyB = aNyB; hA = aHA; hB = aHB;
  vLevel = aLevel; vMore = aMore; vLook = aLook;
  vec2 p = (aPlace.xy + vAt - uFrom) / uRes * 2. - 1.;
  gl_Position = vec4(p.x, -p.y, 0., 1.);
}
`;

export const ICE_FRAG = /* glsl */ `
${SHARED}
${BOX}
uniform sampler2D uCracks;
in vec2 vAt;
flat in vec4 vPlace, nxA, nxB, nyA, nyB, hA, hB, vLevel, vMore, vLook;
out vec4 colour;

vec4 fourth(vec4 x) { x *= x; return x * x; }
// Distance to the sheet's edge, less than 0 inside, and the way out to it. p is on the sheet, in pixels.
vec3 edge(vec2 p, float r) {
  vec4 a = max(vec4(0.), (p.x * nxA + p.y * nyA) / (hA * r)), b = max(vec4(0.), (p.x * nxB + p.y * nyB) / (hB * r));
  // Scaled by the largest, so that the high powers stay within reach of every phone.
  vec4 m4 = max(a, b);
  float m = max(max(m4.x, m4.y), max(m4.z, m4.w)) + 1e-6;
  a /= m; b /= m;
  vec4 a4 = fourth(a), b4 = fourth(b), a16 = fourth(a4), b16 = fourth(b4);
  float g = pow(dot(a16 * a4, vec4(1.)) + dot(b16 * b4, vec4(1.)), .05);
  vec4 wa = a16 * a * a * a / hA, wb = b16 * b * b * b / hB;
  vec2 n = vec2(dot(wa, nxA) + dot(wb, nxB), dot(wa, nyA) + dot(wb, nyB)) / pow(g, 19.);
  float steep = max(length(n), .2);
  return vec3((g * m - 1.) * r / steep, n / steep);
}
vec2 spin(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(p.x * c + p.y * s, p.y * c - p.x * s); }
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(.1031, .103, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }

// How a plate moves when it rings: each partial has a figure of its own, a sum of plane waves that comes close to the
// true one (a Bessel function around the middle). Higher partials are finer.
float figure(vec2 p, vec4 w, float w5, float seed) {
  vec4 k = vec4(4.6, 7.4, 10.6, 14.2);
  float turn = seed * 6.283, sum = 0.;
  float many = floor(seed * 2.99);
  vec4 n = many < 1. ? vec4(2., 0., 4., 2.) : many < 2. ? vec4(0., 4., 2., 6.) : vec4(4., 2., 0., 4.);
  for (int j = 0; j < 7; j++) {
    float a = float(j) * .448799;
    float x = dot(p, vec2(cos(a), sin(a)));
    sum += dot(w * cos(n * a + turn), cos(k * x)) + w5 * cos(6. * a + turn) * cos(18. * x);
  }
  return sum * .4;
}

void main() {
  float r = vPlace.z, seed = vLook.z, formed = vMore.y, lit = vMore.z, loud = vMore.w;
  vec2 here = vPlace.xy + vAt, lean = vLook.xy;
  vec2 p = spin(vAt, vPlace.w);
  vec4 rough = texture(uGrain, p / 420. + seed * 7.);
  float chip = (rough.g - .5) * 6. + (texture(uGrain, p / 150. + seed).g - .5) * 3.;
  vec3 e = edge(p, r);
  float d = e.x + chip;
  vec2 way = spin(e.yz, -vPlace.w);
  float soft_ = .8 / uRatio;
  float top = 1. - smoothstep(-soft_, soft_, d);

  // Under it: the wall of the slab going down, green with depth, then its shadow. Ringing lights the water round it.
  vec2 drop = vec2(.35, 1.) * (2.5 + r * .034) - lean * 5.;
  float wall = edge(p - spin(drop, vPlace.w), r).x + chip;
  float below = 1. - smoothstep(-1.5, 2., wall);
  // Whatever spreads out from it is gone before the box ends, or its edge would show.
  float room = 1. - smoothstep(.74, .99, length(vAt) / box(r));
  float shade = .62 * exp(-max(wall, 0.) / 13.) * room;
  vec3 under = mix(vec3(.02, .12, .14), vec3(.07, .33, .35), .5 + .5 * rough.r) * below * (1. + .5 * lit);
  under += vec3(.16, .46, .48) * exp(-max(d, 0.) / (7. + r * .13)) * loud * .75 * room;
  float cover = max(below, shade);
  if (top <= 0.) {
    colour = vec4(under, cover);
    return;
  }

  float inner = clamp(-d / r, 0., 1.);
  float cloud = texture(uGrain, p / 900. + seed * 3.).r, mist = texture(uGrain, p / 330. + seed * 1.7).r;
  // Looking down through clear ice: dark where it is deep, milky where air froze into it and where it thins out.
  float milk = smoothstep(.42, .78, cloud * .62 + mist * .38) * .62 + .5 * exp(d / (5. + r * .1));
  vec3 c = mix(vec3(.016, .098, .135), vec3(.07, .235, .28), mist);
  c = mix(c, vec3(.44, .63, .675), clamp(milk, 0., 1.) * .58);
  // Cracks hang down into it, so the deeper part slides against the top as the sheet leans.
  vec2 at = p / 760. + vec2(seed * 5.3, seed * 9.1);
  vec4 near = texture(uCracks, at), deep = texture(uCracks, at * 1.4 + .37 + spin(lean, vPlace.w) * .012);
  c += vec3(.72, .84, .86) * (near.r * .62 + near.g * .34 + deep.r * .12 + deep.g * .14);
  c += vec3(.7, .85, .88) * (near.b * .4 + deep.b * .13);

  // Frost lies in drifts until the sheet rings; then it walks to the places that stay still.
  vec2 unit = p / r;
  float boost = vLevel.x + vLevel.y * 1.7 + vLevel.z * 2.8 + vLevel.w * 4. + vMore.x * 5. + 1e-4;
  float f = figure(unit, vec4(vLevel.x, vLevel.y * 1.7, vLevel.z * 2.8, vLevel.w * 4.) / boost, vMore.x * 5. / boost, seed);
  float still = exp(-f * f * 110.);
  float drift = smoothstep(.38, .8, mist * .6 + rough.g * .4);
  float frost = mix(.06 + .5 * drift, still, formed);
  // A hand polishes the ice it moves over.
  float warm = 0.;
  for (int i = 0; i < ${HANDS}; i++) if (uHands[i].z > .5) {
    float away = length(here - uHands[i].xy);
    warm += exp(-away * away / 1300.) * (.4 + .6 * uHands[i].w);
  }
  frost *= 1. - .5 * min(1., warm);
  // Powder: every speck is there or not. While it is loud they jump.
  vec2 id = floor(p * 1.15 + .5);
  float jump = floor(uTime * 24.) * step(.04, loud);
  float speck = hash(id + seed * 311.), glint = hash(id + 31.7 + jump);
  float powder = smoothstep(speck - .12, speck + .12, frost * 1.05 - .06);
  c = mix(c, vec3(.83, .92, .935), powder * (.34 + .5 * glint) * mix(.62, 1., formed));

  // Between the still lines the surface swells, and light comes up through it.
  c += vec3(.12, .34, .37) * loud * (.3 + .7 * smoothstep(.02, .3, abs(f)));
  c += vec3(.045, .085, .09) * lit;
  c += SUN * vec3(.34, .29, .24) * min(1.2, warm);
  c += vec3(.5, .66, .66) * dot(ripple(here), LIGHT) * .42;
  // The sky lies on it, and slides as it leans.
  vec2 sky = (here - uFrom) / uRes + lean * .16;
  float sun = exp(-length((sky - vec2(.1, -.12)) * vec2(1., .8)) * 2.1);
  c += SUN * sun * .34 + vec3(.05, .09, .1) * smoothstep(.45, .8, texture(uGrain, sky * .6 + .2).r);

  // The broken edge: a bevel, bright where it faces the sun and dark where it turns away.
  float facing = dot(way, LIGHT) + dot(lean, way) * .8;
  float bevel = smoothstep(-5.5, -1.2, d) * (.75 + .5 * rough.g), line = exp(-sq(d + 1.1)), lip = exp(-sq((d + 6.) / 1.6));
  c = mix(c, mix(vec3(.15, .29, .325), vec3(1.02, .93, .83), smoothstep(-.35, .95, facing)), bevel * .8);
  c += vec3(.3, .33, .33) * line * (.35 + .65 * max(facing, 0.)) + vec3(.16, .19, .19) * lip * max(-facing + .3, 0.);
  // The key note is a little clearer and bluer.
  c = mix(c * vec3(.95, 1.01, 1.03), c * vec3(.83, .98, 1.12) + vec3(0., .01, .022), vLook.w);

  c = c / (1. + max(vec3(0.), c - .8) * .8);
  colour = vec4(mix(under, dither(c), top), mix(cover, 1., top));
}
`;
