import { STAGE } from '../stage';
import { WIRES } from './events';

/** Everything is in units of the stage, from its top left. The view may go on past its edges. */
const SHARED = /* glsl */ `
precision highp float;
// Not pow(x, 2.), which is undefined below 0.
float sq(float x) { return x * x; }
// The size of the view, where its top left corner is, and the pixels for each unit.
uniform vec2 uRes;
uniform vec2 uFrom;
uniform float uRatio;
uniform float uTime;
// How hot the amp is, 0..1.
uniform float uHot;
// How big things are drawn: 1 on a wide stage, less on a phone's.
uniform float uUnit;
// The lamp over the left of the stage, which drifts a little, a dim one far off on the right, and the amp's glow low in the middle. Stage units; z is height.
uniform vec3 uLamp;
uniform vec3 uFill;
uniform vec3 uAmp;
const float PI = 3.14159265;
const vec3 LAMP = vec3(1., .96, .9);
const vec3 FILL = vec3(.62, .7, .82);
const vec3 GLOW = vec3(1., .42, .12);
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(.1031, .103, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) {
  float h = 0., a = .5;
  for (int i = 0; i < 4; i++) { h += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.; a *= .5; }
  return h;
}
vec4 place(vec2 p) { return vec4((p.x - uFrom.x) / uRes.x * 2. - 1., 1. - (p.y - uFrom.y) / uRes.y * 2., 0., 1.); }
// Steel as it gets hotter: dull red, orange, then nearly white.
vec3 glowing(float h) {
  vec3 c = mix(vec3(.55, .03, .0), vec3(1., .3, .04), smoothstep(.2, .6, h));
  return mix(c, vec3(1., .82, .55), smoothstep(.72, 1., h)) * h * h;
}
// What things cast their shadows by: the lamp, high on the left, so they fall short and soft to the lower right.
const vec2 CAST = vec2(.55, .85);
float box(vec2 p, vec2 h, float r) { vec2 d = abs(p) - h + r; return length(max(d, 0.)) + min(max(d.x, d.y), 0.) - r; }
`;

/** Where on the stage a pixel is. */
const HERE = /* glsl */ `
vec2 here() { return vec2(gl_FragCoord.x, uRes.y * uRatio - gl_FragCoord.y) / uRatio + uFrom; }
`;

export const FULL_VERT = /* glsl */ `
void main() { gl_Position = vec4(position.xy, 0., 1.); }
`;

/** The ground: honed black slate under one lamp. It does not move, so it is drawn once. */
export const GROUND_FRAG = /* glsl */ `
${SHARED}
${HERE}
out vec4 colour;
void main() {
  vec2 p = here();
  // Long faint layers, as slate splits, and the fine grain of the stone across them.
  float layer = fbm(vec2(p.x * .0016 + p.y * .0005, p.y * .011) * 1.3);
  float vein = smoothstep(.62, .7, fbm(vec2(p.x * .003 - p.y * .001, p.y * .02))) * .5;
  float fine = noise(p * .9) * .6 + noise(p * .31) * .4;
  float speck = step(.988, hash(floor(p * .7)));
  vec3 stone = vec3(.07, .078, .09) * (.72 + .56 * layer) * (.88 + .2 * fine) + speck * vec3(.02, .021, .024) + vein * vec3(.016, .017, .02);
  // The lamp makes a broad pool of light on it, over the fan of chords, and the far corners fall away into the dark.
  vec2 S = vec2(${STAGE.width.toFixed(1)}, ${STAGE.height.toFixed(1)});
  float lit = exp(-sq(length((p - S * vec2(.36, .5)) * vec2(.72, 1.)) / (S.x * .4)));
  float sheen = exp(-sq(length((p - S * vec2(.3, .34)) * vec2(.8, 1.)) / (S.x * .17)));
  vec2 e = abs(p / S - .5) * 2.;
  float corners = 1. - .55 * smoothstep(.5, 1.5, length(e * vec2(1., .85)));
  // Warmer where the lamp falls, cooler and darker away from it.
  vec3 warmth = mix(vec3(.8, .87, 1.), vec3(1.08, 1., .9), lit);
  colour = vec4((stone * warmth * (.44 + 1.75 * lit) + vec3(.03, .029, .027) * sheen * (.6 + .6 * fine)) * corners, 1.);
}
`;

/**
 * Shows the ground, with the felt arc the chords are strung across, and the warmth of the amp in the air above hot
 * wires, and the air there trembling.
 */
export const SHOW_FRAG = /* glsl */ `
${SHARED}
${HERE}
uniform sampler2D uGround;
uniform vec4 uWires[${WIRES}];
uniform float uHeat[${WIRES}];
// The felt: the middle of its arc, its inner and outer radius, the angles it runs between, and how hard each socket's part of it shakes.
uniform vec2 uCentre;
uniform vec2 uFelt;
uniform vec2 uArc;
uniform vec4 uSockets;
uniform vec4 uShake;
// How much each socket's felt is lit by the pick over it, and how far through its bar the beat is.
uniform vec4 uLit;
uniform float uBar;
out vec4 colour;
float far(vec2 p, vec4 w) {
  vec2 d = w.zw - w.xy;
  float t = clamp(dot(p - w.xy, d) / max(dot(d, d), 1e-3), 0., 1.);
  return length(w.xy + d * t - p);
}
// How far outside the felt a point is: a band round the arc with rounded ends.
float felt(vec2 p) {
  vec2 q = p - uCentre;
  float r = length(q), a = atan(q.y, q.x);
  float mid = (uArc.x + uArc.y) * .5, half_ = abs(uArc.x - uArc.y) * .5;
  float along = (abs(a - mid) - half_) * r;
  float across = abs(r - (uFelt.x + uFelt.y) * .5) - (uFelt.y - uFelt.x) * .5;
  // Its ends are round.
  float k = (uFelt.y - uFelt.x) * .5;
  return length(max(vec2(along, across) + k, 0.)) + min(max(along, across) + k, 0.) - k;
}
void main() {
  vec2 p = here();
  float warm = 0., air = 0.;
  for (int i = 0; i < ${WIRES}; i++) {
    float h = uHeat[i];
    if (h <= .01) continue;
    float d = far(p, uWires[i]);
    warm += h * h * exp(-d / 46.);
    air += h * exp(-d / 70.);
  }
  // Hot air rises off them and bends what is seen through it.
  vec2 bend = air * 1.6 * vec2(noise(p * .03 + vec2(0., uTime * 1.7)) - .5, noise(p * .03 + vec2(9., uTime * 2.3)) - .5);
  vec2 uv = (p + bend - uFrom) / uRes;
  vec3 c = texture(uGround, vec2(uv.x, 1. - uv.y)).rgb;

  // The felt, where a chug shakes it, moves a little under the pick.
  vec2 q = p - uCentre;
  float a = atan(q.y, q.x), r = length(q);
  float shake = 0.;
  float lamp = 0.;
  for (int i = 0; i < 4; i++) {
    shake += uShake[i] * exp(-sq((a - uSockets[i]) * r / (46. * uUnit)));
    lamp += uLit[i] * exp(-sq((a - uSockets[i]) * r / (58. * uUnit)));
  }
  vec2 fp = p + shake * 2.2 * uUnit * vec2(sin(uTime * 97.), cos(uTime * 83.));
  float u = 1. / uUnit;
  // A ragged edge of loose fibres.
  float ragged = (noise(vec2(a * r * .35, r * .05) * u) - .5) * 5. * uUnit + (noise(fp * 1.7 * u) - .5) * 2.2 * uUnit;
  float d = felt(fp) + ragged;
  float fine = .8 / uRatio;
  float inside = 1. - smoothstep(-fine, fine, d);
  // It stands a little proud of the slate, so the lamp throws a soft shadow from it.
  float under = 1. - smoothstep(-6. * uUnit, 14. * uUnit, felt(p - CAST * 9. * uUnit));
  c *= 1. - .55 * under * (1. - inside);
  if (inside > 0.) {
    // Wool: matted, with fibres running every way, and a nap that catches the lamp along the arc.
    vec2 w = fp * u;
    float mat = fbm(w * .07);
    // Short fibres lying every way: two crossed grains of stretched noise, and loose hairs catching the light.
    vec2 r1 = mat2(.8, .6, -.6, .8) * w, r2 = mat2(.5, -.87, .87, .5) * w;
    float fibres = noise(r1 * vec2(.5, 4.)) * .5 + noise(r2 * vec2(.6, 4.5)) * .5;
    float hair = smoothstep(.82, .98, noise(r1 * vec2(.25, 2.6) + 9.)) + smoothstep(.84, .98, noise(r2 * vec2(.3, 3.) + 3.));
    float nap = .5 + .5 * sin(a * 300. + noise(w * .2) * 6.);
    vec3 wool = vec3(.27, .245, .22) * (.62 + .6 * mat) * (.78 + .44 * fibres) + vec3(.085, .078, .07) * hair + vec3(.018, .016, .014) * nap;
    // Lit from the lamp, darker where it rounds over at its edges, and pressed darker where a chug lands.
    float rim = smoothstep(-18. * uUnit, 0., d);
    vec3 toLamp = normalize(uLamp - vec3(p, 0.));
    vec2 out_ = normalize(q) * sign(r - (uFelt.x + uFelt.y) * .5);
    float lit = .55 + .7 * dot(normalize(vec3(-out_ * rim * .8, 1.)), toLamp);
    wool *= lit * (1. - .45 * rim) * (1. - .3 * min(shake, 1.)) * (1. + .55 * min(lamp, 1.));
    c = mix(c, wool, inside);
  }
  // Eight brass studs along the felt's outer edge count the bar: each lights as the beat passes it, the beats most.
  float rs = uFelt.y - 17. * uUnit;
  for (int i = 0; i < 8; i++) {
    float ang = mix(uArc.y + .07, uArc.x - .07, (float(i) + .5) / 8.);
    vec2 sp = uCentre + rs * vec2(cos(ang), sin(ang));
    float beat = 1. - mod(float(i), 2.);
    float rad = (3.6 + 1.8 * beat) * uUnit;
    vec2 b = p - sp;
    float sd = length(b) - rad;
    float since = fract(uBar - float(i) / 8. + 1.);
    float glow = exp(-since * 22.) * (.55 + .45 * beat);
    if (sd < 3. * uUnit) {
      vec3 sn = normalize(vec3(b / rad * .9, 1.));
      vec3 brass = vec3(.55, .42, .22) * (.35 + .8 * max(dot(sn, normalize(uLamp - vec3(sp, 0.))), 0.)) + vec3(1., .86, .6) * .5 * pow(max(sn.z - .2, 0.), 8.);
      c *= 1. - .5 * (1. - smoothstep(0., 3. * uUnit, sd)) * step(0., sd);
      c = mix(c, brass + vec3(1., .66, .3) * glow * 1.2, 1. - smoothstep(-fine, fine, sd));
    }
    c += vec3(1., .6, .25) * glow * .3 * exp(-max(sd, 0.) / (7. * uUnit));
  }
  // The amp lights the ground from below the stage when it is pushed.
  c += GLOW * .06 * uHot * exp(-length((p - uAmp.xy) * vec2(.5, 1.)) / 600.);
  c += glowing(.6) * .5 * min(warm, 1.5);
  c += (hash(gl_FragCoord.xy) - .5) / 255.;
  colour = vec4(c, 1.);
}
`;

/** What a wire passes from its corners to its pixels: out of one, into the other. */
const WIRE = (way: 'in' | 'out') => /* glsl */ `
${SHARED}
${way} vec2 vOn;
flat ${way} float vLong;
flat ${way} vec4 vEnds, vShape, vWave, vKick;
flat ${way} float vMute;
`;

export const WIRE_VERT = /* glsl */ `
${WIRE('out')}
// Its two ends.
in vec4 aEnds;
// How thick, how much it shines as the pick hovers by, whether it is wound, and how much is shown.
in vec4 aShape;
// How far it swings as plucked, the harmonic a magnet holds, how far that swings, and how hot it is.
in vec4 aWave;
// The last kick of the pick: where along it, how far and which way, how long ago, and how bright its glint.
in vec4 aKick;
// How muted the last stroke on it was.
in float aMute;
uniform float uShadow;
void main() {
  vec2 d = aEnds.zw - aEnds.xy;
  vLong = max(length(d), .001);
  vec2 t = d / vLong, n = vec2(-t.y, t.x);
  float pad = aShape.x + aWave.x + aWave.z + abs(aKick.y) + 30.;
  vOn = vec2(mix(-6., vLong + 6., position.x * .5 + .5), position.y * pad);
  vEnds = aEnds;
  vShape = aShape;
  vWave = aWave;
  vKick = aKick;
  vMute = aMute;
  gl_Position = place(aEnds.xy + t * vOn.x + n * vOn.y + CAST * uShadow * 14. * uUnit);
}
`;

export const WIRE_FRAG = /* glsl */ `
${WIRE('in')}
uniform float uShadow;
out vec4 colour;
// How much of the time a line r thick, swinging from -e to e, covers a point y from its middle.
float cover(float y, float e, float r) {
  e = max(e, .001);
  return (asin(clamp((y + r) / e, -1., 1.)) - asin(clamp((y - r) / e, -1., 1.))) / PI;
}
// A light mirrored in a round wire, seen from above: it shows where the light is square across the wire, and on the
// side of it that faces the light. sharp is how short the glint is along the wire, wide how wide across, in -1..1.
float glint(vec3 light, vec2 p, vec2 along, vec2 across, float a, float sharp, float wide) {
  vec3 h = normalize(normalize(light - vec3(p, 0.)) + vec3(0., 0., 1.));
  float on = dot(h.xy, along);
  vec3 flat_ = h - vec3(along * on, 0.);
  float at = dot(flat_.xy, across) / max(length(flat_), 1e-4);
  return exp(-sharp * on * on) * exp(-sq((a - at) / wide));
}
// Polished steel, round across, as the lamps and the amp light it. a is across, -1..1, and fine the width of a pixel there.
vec3 steel(float a, vec2 p, vec2 along, vec2 across, float fine) {
  float z = sqrt(max(0., 1. - a * a));
  // It mirrors a dark room: lighter where it faces up, almost black at its sides, with a thin bright line of the room's far wall.
  vec3 c = mix(vec3(.025, .028, .034), vec3(.34, .36, .4), smoothstep(.05, .95, z));
  c += vec3(.08, .09, .1) * exp(-sq((a + .55) / .12));
  float w = max(.2, fine);
  c += LAMP * (2.1 * glint(uLamp, p, along, across, a, 90., w) + .32 * glint(uLamp, p, along, across, a, 6., .7));
  c += FILL * (.8 * glint(uFill, p, along, across, a, 140., w) + .1 * glint(uFill, p, along, across, a, 8., .7));
  c += GLOW * uHot * (1.4 * glint(uAmp, p, along, across, a, 60., w) + .25 * glint(uAmp, p, along, across, a, 5., .7));
  return c;
}
void main() {
  float L = vLong, x = vOn.x, s = clamp(x / L, 0., 1.), r = vShape.x * .5;
  float fine = .75 / uRatio;
  // The pick's kick runs out from where it struck as two bends, one each way, and dies away.
  float age = vKick.z, at = vKick.x;
  float run = age * 2.4 * L / max(L, 1.);
  float wide = .035 + age * .25;
  float k = vKick.y * exp(-age * 9.) * (exp(-sq((s - at - run) / wide)) + exp(-sq((s - at + run) / wide))) * .5 * sin(PI * s) * 1.6;
  // How far it swings here: the note itself bows the whole length, a harmonic in loops with still points between.
  // A chug only shakes the wire near the felt, where the palm lets it move at all.
  float x0 = 120. * uUnit;
  float choked = (x / x0) * exp(1. - x / x0) * 1.5;
  float e = vWave.x * mix(sin(PI * s), choked, smoothstep(.5, .7, vMute)) + vWave.z * abs(sin(vWave.y * PI * s));
  float y = vOn.y - k;
  float ends = smoothstep(-1.5, .5, x) * (1. - smoothstep(L - .5, L + 1.5, x));
  float e2 = sqrt(e * e + fine * fine);
  float covered = cover(y, e2, r + fine * .5) * ends * vShape.w;
  if (uShadow > .5) {
    float soft = cover(y, sqrt(e2 * e2 + 40. * uUnit), r + 4. * uUnit) * ends;
    colour = vec4(0., 0., 0., 1.) * soft * .6 * vShape.w;
    return;
  }
  vec2 d = (vEnds.zw - vEnds.xy) / L;
  vec2 across = vec2(-d.y, d.x);
  vec2 p = vEnds.xy + d * x + across * vOn.y;
  // Still, it is crisp and round. Swinging, its light is smeared over the width it swings through.
  float blur = smoothstep(r * .4, r * 2.5, e);
  float f = fine / r;
  float ay = clamp(y / r, -1., 1.);
  vec3 crisp = steel(ay, p, d, across, f);
  vec3 smeared = (steel(0., p, d, across, 1.) * .5 + steel(.6, p, d, across, 1.) * .25 + steel(-.6, p, d, across, 1.) * .25) * mix(1., .8, blur);
  vec3 col = mix(crisp, smeared, blur);
  // A wound wire is a coil of fine wire round a core: ridges that lean across it. A plain one has fine drawn scratches along it.
  float coil = .5 + .5 * sin((x + ay * r * .6) * 2.4 / uUnit);
  col *= mix(.9 + .2 * noise(vec2(x * .35, 3.)), .62 + .5 * coil * (.4 + .6 * sqrt(max(0., 1. - ay * ay))), vShape.z * (1. - blur));
  // The pick's glint, where it met the wire, and the sheen of the wires it would meet.
  float spot = exp(-sq((s - at) * L / (9. * uUnit)));
  // A scratch only flicks it, dull and grey.
  vec3 spark = mix(vec3(1., .86, .62), vec3(.5, .52, .56), step(.9, vMute));
  col += spark * vKick.w * spot * (1.2 + 2. * exp(-ay * ay * 3.));
  float hint = vShape.y;
  col += vec3(.75, .8, .88) * .3 * max(hint, 0.) * (.45 + .55 * exp(-ay * ay * 4.));
  col *= 1. - .4 * max(-hint, 0.);
  float h = vWave.w;
  col += glowing(h) * 1.4;
  // Hot, it lights the air around it.
  float out_ = max(abs(y) - e - r, 0.);
  vec3 halo = glowing(h) * (.55 * exp(-out_ / 5.) + .25 * exp(-out_ / 18.)) * ends;
  colour = vec4(col * covered + halo * (1. - covered), covered);
}
`;

const THING = (way: 'in' | 'out') => /* glsl */ `
${SHARED}
${way} vec2 vOn;
flat ${way} vec4 vPlace, vKind, vTint, vMore;
`;

/** The kinds of thing there are, as the shader knows them. */
export const KIND = { plate: 0, socket: 1, post: 2, peg: 3, pedal: 4, dial: 5, dock: 6, magnet: 7, pick: 8, track: 9, palm: 10 } as const;

export const THING_VERT = /* glsl */ `
${THING('out')}
// Where it is, which way it turns, and its size: half its width, in stage units.
in vec4 aPlace;
// What kind it is, how much a hand is on it, how high it stands, and how much of it shows.
in vec4 aKind;
// A colour of its own, and how much of it is in it.
in vec4 aTint;
// What else its kind needs.
in vec4 aMore;
uniform float uShadow;
void main() {
  float blur = aKind.x == 8. ? length(aMore.xy) : 0.;
  vOn = position.xy * (1.25 + blur);
  vPlace = aPlace;
  vKind = aKind;
  vTint = aTint;
  vMore = aMore;
  float c = cos(aPlace.z), s = sin(aPlace.z);
  vec2 q = vOn * aPlace.w;
  vec2 lift = CAST * uShadow * (aKind.z + 2.) * uUnit;
  gl_Position = place(aPlace.xy + vec2(q.x * c - q.y * s, q.x * s + q.y * c) + lift);
}
`;

/**
 * Every solid thing on the slate, each a shape worked out where it is drawn: brass plates bolted down, brass posts and
 * pegs, the steel loop pedal with its footswitch and light, the knurled pace dial, the steel dock, horseshoe magnets,
 * and the amber celluloid pick. Each is a height over its outline, so its edges catch the lamp.
 */
export const THING_FRAG = /* glsl */ `
${THING('in')}
uniform float uShadow;
out vec4 colour;
float hex(vec2 p, float r) { const vec3 k = vec3(-.866025404, .5, .577350269); p = abs(p); p -= 2. * min(dot(k.xy, p), 0.) * k.xy; p -= vec2(clamp(p.x, -k.z * r, k.z * r), r); return length(p) * sign(p.y); }
// A pick: a rounded triangle, its tip along +y and its shoulders broad.
float pickShape(vec2 p) {
  const float k = 1.7320508;
  float r = .5;
  p = vec2(p.x, (p.y - .02) * 1.1);
  p.x = abs(p.x) - r;
  p.y = p.y + r / k;
  if (p.x + k * p.y > 0.) p = vec2(p.x - k * p.y, -k * p.x - p.y) / 2.;
  p.x -= clamp(p.x, -2. * r, 0.);
  return -length(p) * sign(p.y) - .3;
}
// The horseshoe, legs along +y: a half ring, and two straight legs to the poles.
float shoe(vec2 p) {
  const float R = .5, W = .2;
  vec2 q = p - vec2(0., -.1);
  if (q.y < 0.) return abs(length(q) - R) - W;
  vec2 b = vec2(abs(abs(q.x) - R) - W, q.y - .85);
  return length(max(b, 0.)) + min(max(b.x, b.y), 0.);
}
// The outline of each kind, in units of its size, and from it, how far it is from its edge.
float shape(vec2 p) {
  float k = vKind.x;
  if (k < 1.5) return box(p, vec2(.78, 1.), .24);
  if (k < 2.5) return length(p) - .62;
  if (k < 3.5) return min(length(p) - .55, box(p - vec2(.95, 0.), vec2(.55, .36), .34));
  if (k < 4.5) return box(p, vec2(1., .74), .14);
  if (k < 5.5) {
    float m = length(p) - .66;
    for (int i = 0; i < 3; i++) { float a = (float(i) - 1.) * .87; m = min(m, length(p - vec2(sin(a), -cos(a)) * .9) - .075); }
    return m;
  }
  if (k < 6.5) return box(p, vec2(1., .76), .2);
  if (k < 7.5) return shoe(p);
  if (k < 8.5) return pickShape(p);
  if (k < 9.5) return length(vec2(max(abs(p.x) - 1., 0.), p.y)) - vMore.x;
  return length(p * vec2(2.4, 1.)) - .8;
}
// How a lamp falls on a face tipped by n, from above.
vec3 lightOn(vec3 n, vec2 at, float shine, vec3 base, float spec) {
  vec3 v = vec3(0., 0., 1.);
  vec3 l1 = normalize(uLamp - vec3(at, 0.)), l2 = normalize(uFill - vec3(at, 0.)), l3 = normalize(uAmp - vec3(at, 0.));
  vec3 c = base * (.18 + .8 * max(dot(n, l1), 0.) + .22 * FILL * max(dot(n, l2), 0.));
  c += spec * (LAMP * pow(max(dot(n, normalize(l1 + v)), 0.), shine) + FILL * .4 * pow(max(dot(n, normalize(l2 + v)), 0.), shine) + GLOW * uHot * .5 * pow(max(dot(n, normalize(l3 + v)), 0.), shine * .5));
  return c;
}
// A face with its edge rounded over b wide: the way it tips there.
vec3 bevel(vec2 p, float d, float b, float px) {
  vec2 e = vec2(px * 1.5, 0.);
  vec2 g = vec2(shape(p + e.xy) - shape(p - e.xy), shape(p + e.yx) - shape(p - e.yx)) / (2. * e.x);
  float t = clamp(-d / b, 0., 1.);
  float tilt = (1. - t) * 1.8;
  return normalize(vec3(g * tilt, 1.));
}
void main() {
  vec2 p = vOn;
  float size = vPlace.w, px = 1. / (size * uRatio), k = vKind.x;
  // The pick, moving fast, is smeared along its path.
  float d = shape(p);
  float cov = 1. - smoothstep(-px, px, d);
  if (k > 8.5) {
    // The path the pick swings along, faint, brighter at its turns; and the shadow of a hand lying across the wires.
    if (uShadow > .5) discard;
    if (k < 9.5) {
      float ends = 1. - smoothstep(-px, px, length(vec2(abs(p.x) - 1., p.y)) - vMore.x * 2.2);
      float a = (.1 + .14 * vKind.y) * cov + (.25 + .2 * vKind.y) * ends;
      colour = vec4(1., .92, .8, 1.) * a * vKind.w;
    } else colour = vec4(0., 0., 0., 1.) * (1. - smoothstep(-.4, .3, d)) * .45 * vKind.w;
    return;
  }
  if (k > 7.5) {
    cov = 0.;
    for (int i = 0; i < 6; i++) cov += 1. - smoothstep(-px, px, shape(p - vMore.xy * (float(i) / 5. - .5)));
    cov /= 6.;
  }
  if (uShadow > .5) {
    float soft = (.05 + .02 * vKind.z) / max(size, 1.) * 30. * uUnit;
    float sh = 1. - smoothstep(-soft, soft * 1.5, d);
    float dark = k > 7.5 ? mix(.5, .2, clamp(vKind.z / 30., 0., 1.)) : k > 6.5 ? .55 : .6;
    colour = vec4(0., 0., 0., 1.) * sh * dark * vKind.w;
    return;
  }
  if (cov <= 0.) discard;
  vec2 at = vPlace.xy + vec2(p.x * cos(vPlace.z) - p.y * sin(vPlace.z), p.x * sin(vPlace.z) + p.y * cos(vPlace.z)) * size;
  // Tipping by the turn as well, so light falls the same way whatever way it lies.
  float cz = cos(vPlace.z), sz = sin(vPlace.z);
  vec3 c;
  float hand = vKind.y;
  if (k < 1.5) {
    // A brass anchor plate, brushed along the chord, with three hex bolts that hold the wires and two screws behind.
    vec3 n = bevel(p, d, .2, px);
    float brush = noise(vec2(p.x * 3., p.y * 90.)) * .5 + noise(vec2(p.x * 1.5, p.y * 260.)) * .5;
    vec3 brass = vec3(.62, .46, .22) * (.82 + .3 * brush);
    vec2 tn = vec2(n.x * cz - n.y * sz, n.x * sz + n.y * cz);
    c = lightOn(vec3(tn, n.z), at, 24., brass, .45) * (k > .5 ? .72 : 1.);
    // Brushed, it shines in a band across the brushing, and its rounded edge falls dark.
    vec3 l1 = normalize(uLamp - vec3(at, 0.));
    c += vec3(1., .84, .55) * .2 * exp(-sq((p.x + dot(l1.xy, vec2(cz, sz)) * .8) * 2.4)) * (.5 + .7 * brush) * (k > .5 ? .5 : 1.);
    c *= .62 + .38 * smoothstep(0., -.16, d);
    for (int i = 0; i < 3; i++) {
      vec2 b = p - vec2(.42, (float(i) - 1.) * .48);
      float hd = hex(b.yx, .16);
      float bin = 1. - smoothstep(-px, px, hd);
      vec3 bn = normalize(vec3(b * 2.2 * step(.09, length(b)), 1.));
      vec3 bc = lightOn(vec3(bn.x * cz - bn.y * sz, bn.x * sz + bn.y * cz, bn.z), at, 40., vec3(.7, .55, .3), .7);
      bc *= 1. - .5 * smoothstep(.05, .0, abs(hd + .05));
      c = mix(c * (1. - .4 * (1. - smoothstep(0., .12, hd))), bc, bin * (k > .5 ? 0. : 1.));
      // An empty socket shows the bare holes the bolts went in.
      c = mix(c, vec3(.03), (1. - smoothstep(-px, px, length(b) - .07)) * step(.5, k));
    }
    for (int i = 0; i < 2; i++) {
      vec2 b = p - vec2(-.46, (float(i) * 2. - 1.) * .6);
      float sd = length(b) - .1;
      vec3 sn = normalize(vec3(b * 5., 1.));
      vec3 sc = lightOn(vec3(sn.x * cz - sn.y * sz, sn.x * sz + sn.y * cz, sn.z), at, 30., vec3(.5, .4, .22), .5);
      sc *= 1. - .7 * (1. - smoothstep(.01, .02, abs(dot(b, vec2(.7, .7)))));
      c = mix(c, sc, 1. - smoothstep(-px, px, sd));
    }
    c += vec3(1., .82, .5) * .12 * hand;
  } else if (k < 3.5) {
    // A turned brass post, domed; a peg is a larger one with a flat wing to turn it by.
    vec3 n = bevel(p, d, k > 2.5 ? .35 : .45, px);
    vec2 tn = vec2(n.x * cz - n.y * sz, n.x * sz + n.y * cz);
    float ring = smoothstep(.02, 0., abs(length(p) - .38)) * (k > 2.5 ? 1. : 0.);
    c = lightOn(vec3(tn, n.z), at, 36., vec3(.7, .53, .26), .85) * (1. - .45 * ring);
    // The wire wound round it, as a dark notch.
    c *= 1. - .35 * smoothstep(.12, .0, abs(p.y)) * step(p.x, 0.) * step(length(p), .62);
    c += vec3(1., .85, .55) * .22 * hand;
  } else if (k < 4.5) {
    // The loop pedal: a brushed steel box, a chrome footswitch below, and its light above.
    vec3 n = bevel(p, d, .1, px);
    float brush = noise(vec2(p.x * 160., p.y * 2.)) * .6 + noise(vec2(p.x * 400., p.y * 6.)) * .4;
    vec3 steelTop = vec3(.3, .31, .33) * (.85 + .25 * brush);
    c = lightOn(n, at, 18., steelTop, .5);
    // Brushed metal shines in a band across the brushing.
    vec3 l1 = normalize(uLamp - vec3(at, 0.));
    c += LAMP * .1 * exp(-sq((p.y + l1.y * .6) * 2.2)) * (.6 + .6 * brush);
    // Four screws, the jacks at its sides, and a faint panel line.
    for (int i = 0; i < 4; i++) {
      vec2 sp = vec2(float(i / 2) * 1.76 - .88, mod(float(i), 2.) * 1.3 - .65);
      vec2 b = p - sp;
      vec3 sn = normalize(vec3(b * 14., 1.));
      c = mix(c, lightOn(sn, at, 30., vec3(.35), .6) * (1. - .6 * (1. - smoothstep(.004, .012, abs(b.x - b.y)))), 1. - smoothstep(-px, px, length(b) - .055));
    }
    c *= 1. - .35 * (1. - smoothstep(0., px * 2., abs(p.y + .22) - .004)) * step(abs(p.x), .9);
    // The footswitch sinks in when it is pressed.
    vec2 f = p - vec2(0., .28);
    float fd = length(f) - .28;
    float press = vMore.y;
    vec3 fn = normalize(vec3(f * (3. - press * 1.5), 1.));
    vec3 chrome = lightOn(fn, at, 60., vec3(.42, .43, .45), 1.4);
    chrome += vec3(.6, .62, .66) * .2 * smoothstep(.28, .0, length(f - vec2(-.07, -.08)));
    chrome *= 1. - .25 * press;
    c = mix(c * (1. - .5 * (1. - smoothstep(0., .08, fd))), chrome, 1. - smoothstep(-px, px, fd));
    c = mix(c, vec3(.02), (1. - smoothstep(-px, px, abs(fd + .015) - .012)) * .7);
    // Its light: red, brighter as it is lit, with a glow round it.
    vec2 led = p - vec2(0., -.42);
    float ld = length(led) - .065;
    float on = vMore.x;
    vec3 lc = mix(vec3(.16, .02, .02), vec3(1., .2, .12), on) + vec3(1., .75, .6) * on * smoothstep(.05, .0, length(led - vec2(-.02, -.02)));
    c = mix(c, vec3(.04), 1. - smoothstep(-px, px, ld - .03));
    c = mix(c, lc, 1. - smoothstep(-px, px, ld));
    c += vec3(1., .15, .08) * on * .5 * exp(-length(led) * 9.);
    // Four small lights to its right: as many bars as a press would keep.
    for (int i = 0; i < 4; i++) {
      vec2 b = p - vec2(.3 + float(i) * .15, -.42);
      float bd = length(b) - .035;
      float lit = step(float(i) + .5, vMore.z);
      c = mix(c, vec3(.05), 1. - smoothstep(-px, px, bd - .02));
      c = mix(c, mix(vec3(.12, .11, .1), vec3(1., .9, .72), lit), 1. - smoothstep(-px, px, bd));
      c += vec3(1., .8, .5) * lit * .25 * exp(-length(b) * 30.);
    }
    c += vec3(.7, .75, .82) * .06 * hand;
  } else if (k < 5.5) {
    // The pace dial: a knurled black knob with a pointer, and three marks round it, the one it points at lit.
    float r = length(p), a = atan(p.x, -p.y);
    vec3 n = bevel(p, d, .22, px);
    float knurl = .5 + .5 * sin(a * 40.);
    vec3 knob = vec3(.05, .05, .055) * (1. + .5 * knurl * smoothstep(.48, .62, r));
    c = lightOn(n, at, 50., knob, .7);
    c += vec3(.22) * smoothstep(.02, 0., abs(r - .44)) * .5;
    float turn = vMore.x;
    vec2 dir = vec2(sin(turn), -cos(turn));
    float along = dot(p, dir), off = abs(dot(p, vec2(-dir.y, dir.x)));
    c = mix(c, vec3(.92, .9, .86), (1. - smoothstep(.035 - px, .035 + px, off)) * step(.12, along) * step(along, .5));
    c += vec3(.7, .75, .82) * .08 * hand;
    // Its three marks, on the slate round it: the one it points at glows.
    for (int i = 0; i < 3; i++) {
      float m = (float(i) - 1.) * .87;
      vec2 mp = p - vec2(sin(m), -cos(m)) * .9;
      float on = step(abs(float(i) - vMore.y), .5);
      float md = length(mp) - .055 - .02 * on;
      vec3 mc = mix(vec3(.3, .31, .33), vec3(1., .93, .82), on);
      c = mix(c, mc, 1. - smoothstep(-px, px, md));
    }
  } else if (k < 6.5) {
    // The dock: a steel tray with a raised rim and a dark well the magnets lie in.
    vec3 n = bevel(p, d, .12, px);
    float well = box(p, vec2(.84, .58), .14);
    float brush = noise(vec2(p.x * 120., p.y * 3.));
    c = lightOn(n, at, 16., vec3(.26, .27, .29) * (.9 + .2 * brush), .4);
    vec3 wn = normalize(vec3(-normalize(p + 1e-4) * (1. - smoothstep(-.08, 0., well)) * .9, 1.));
    vec3 inner = lightOn(wn, at, 10., vec3(.06, .062, .068) * (.9 + .2 * noise(p * 40.)), .1);
    c = mix(c, inner, 1. - smoothstep(-px, px, well));
    c += vec3(.7, .75, .82) * .06 * hand;
  } else if (k < 7.5) {
    // A horseshoe magnet: painted red, with its two poles bare ground steel, and a band of its part's colour.
    vec3 n = bevel(p, d, .16, px);
    vec2 tn = vec2(n.x * cz - n.y * sz, n.x * sz + n.y * cz);
    float pole = smoothstep(.5, .54, p.y);
    vec3 paint = mix(vec3(.44, .07, .06), vec3(.4, .41, .44), pole);
    c = lightOn(vec3(tn, n.z), at, mix(28., 60., pole), paint, mix(.7, 1.2, pole));
    float band = (1. - smoothstep(.05, .07, abs(p.y + .62))) * step(p.y, -.1) * vTint.a;
    c = mix(c, vTint.rgb * (.7 + .5 * max(0., n.z)), band);
    // Singing, its poles hum with the wire.
    c += vTint.rgb * .7 * vMore.x * pole;
    c += vec3(1., .9, .8) * .14 * hand;
  } else {
    // The pick: ivory celluloid, a little clear, mottled, with a gloss that follows its edge. A ghost is its loop's colour.
    vec3 n = bevel(p, d, .28, px);
    vec2 tn = vec2(n.x * cz - n.y * sz, n.x * sz + n.y * cz);
    float mottle = fbm(p * 3.2 + 11.);
    vec3 amber = mix(vec3(.93, .87, .76), vec3(.6, .46, .3), smoothstep(.5, .8, mottle));
    amber = mix(amber, vTint.rgb, vTint.a);
    c = lightOn(vec3(tn, n.z), at, 70., amber, 1.1);
    c += amber * .35 * smoothstep(.0, -.3, d);
    // Struck, it flashes where it meets the wires.
    c += vec3(1., .9, .7) * vMore.z * .5;
  }
  float there = vKind.w * (k > 7.5 ? mix(1., .82, 1. - vTint.a) : 1.);
  colour = vec4(c, 1.) * cov * there;
}
`;
