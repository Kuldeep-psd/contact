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
// The lamp over the left of the stage, which drifts a little, a dim one far off on the right, and the amp's glow low in the middle. Stage units; z is height.
uniform vec3 uLamp;
uniform vec3 uFill;
uniform vec3 uAmp;
// How much the stage is each instrument's, as it changes: electric, acoustic, sitar.
uniform vec3 uLook;
const float PI = 3.14159265;
const vec3 LAMP = vec3(.95, .97, 1.);
const vec3 FILL = vec3(.75, .62, .5);
const vec3 GLOW = vec3(1., .42, .12);
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(.1031, .103, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
vec4 place(vec2 p) { return vec4((p.x - uFrom.x) / uRes.x * 2. - 1., 1. - (p.y - uFrom.y) / uRes.y * 2., 0., 1.); }
// Steel as it gets hotter: dull red, orange, then nearly white.
vec3 glowing(float h) {
  vec3 c = mix(vec3(.55, .03, .0), vec3(1., .3, .04), smoothstep(.2, .6, h));
  return mix(c, vec3(1., .82, .55), smoothstep(.72, 1., h)) * h * h;
}
// What the strings are: steel, phosphor bronze, and a sitar's brassy steel.
vec3 strings() { return uLook.x * vec3(1.) + uLook.y * vec3(1.1, .8, .52) + uLook.z * vec3(1.1, .9, .6); }
// What wires and posts cast their shadows by: the lamp, which is high, so they fall short and soft.
const vec2 CAST = vec2(7., 10.);
`;

/** Where on the stage a pixel is. */
const HERE = /* glsl */ `
vec2 here() { return vec2(gl_FragCoord.x, uRes.y * uRatio - gl_FragCoord.y) / uRatio + uFrom; }
`;

export const FULL_VERT = /* glsl */ `
void main() { gl_Position = vec4(position.xy, 0., 1.); }
`;

/** The ground: honed black slate. It does not move, so it is drawn once. */
export const GROUND_FRAG = /* glsl */ `
${SHARED}
${HERE}
out vec4 colour;
float grain(vec2 p) {
  float h = 0., a = .5;
  for (int i = 0; i < 5; i++) { h += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.; a *= .5; }
  return h;
}
// Wood, its fibres running across the stage, with the figure of its rings drifting through them.
vec3 wood(vec2 p, vec3 base, float figure) {
  float fibre = grain(vec2(p.x * .0011 + .4 * noise(p * .0021), p.y * .06));
  float rings = .5 + .5 * sin(p.y * .045 + 9. * noise(p * vec2(.0012, .004)));
  return base * (.72 + .5 * fibre) * (1. - figure * .3 + figure * .45 * rings);
}
// A thin line of inlay, d pixels from where it runs.
float inlaid(float d, float w) { return 1. - smoothstep(w - .8, w + .8, abs(d)); }
// A sitar's ivory inlay, as on its neck and gourd: a lotus opening from each corner of the window, and a fine border joining them.
float inlay(vec2 q) {
  vec2 size = uRes;
  float R = clamp(.2 * min(size.x, size.y), 120., 230.);
  vec2 c = vec2(q.x < size.x * .5 ? 0. : size.x, q.y < size.y * .5 ? 0. : size.y);
  vec2 d = abs(q - c);
  float r = length(d), a = atan(d.y, d.x);
  float k = 0.;
  // The bud: small petals, filled.
  float bud = R * (.16 + .1 * pow(abs(cos(a * 4.)), 1.5));
  k += 1. - smoothstep(bud - 1., bud + 1., r);
  k += inlaid(r - R * .3, 1.2) + inlaid(r - R * .335, .7);
  // The open lotus: twelve petals round the whole flower, three of them in each corner, with a vein down each.
  float petal = R * (.34 + .42 * pow(abs(cos(a * 6.)), .7));
  k += inlaid(r - petal, 1.1) * step(R * .33, r);
  k += inlaid(sin(a * 6.) * r, .6) * step(R * .36, r) * step(r, petal - 4.);
  k += inlaid(r - R * .8, 1.) + inlaid(r - R * .84, .6);
  // A ring of beads round it.
  float beads = length(vec2(fract(a * 24. / 3.14159) - .5, (r - R * .93) / (R * 3.14159 / 48.)));
  k += 1. - smoothstep(.16, .22, beads);
  // The border, set in from the edges, with a bead between its two lines here and there.
  float e = min(min(q.x, size.x - q.x), min(q.y, size.y - q.y));
  k += (inlaid(e - 16., .7) + inlaid(e - 21., .5)) * step(R * .97, r);
  return clamp(k, 0., 1.);
}
void main() {
  vec2 p = here();
  // Long faint layers, as slate splits, and the fine grain of the stone across them.
  float layer = grain(vec2(p.x * .0016 + p.y * .0005, p.y * .011));
  float fine = noise(p * .9) * .6 + noise(p * .31) * .4;
  float speck = step(.985, hash(floor(p * .7)));
  vec3 stone = vec3(.06, .064, .07) * (.78 + .44 * layer) * (.9 + .16 * fine) + speck * vec3(.014, .015, .017);
  // An acoustic's spruce top; a sitar's dark lacquered rosewood, a little red, with ivory set in it.
  vec3 rose = wood(p, vec3(.085, .028, .022), .7);
  rose = mix(rose, vec3(.5, .44, .34) * (.8 + .3 * noise(p * .3)), .8 * inlay(p - uFrom));
  stone = uLook.x * stone + uLook.y * wood(p, vec3(.16, .1, .052), .35) + uLook.z * rose;
  // The lamp makes a broad pool of light on it, where it hangs on average, and the far corners fall away into the dark.
  float lit = exp(-sq(length((p - vec2(${(STAGE.width * 0.34).toFixed(1)}, ${(STAGE.height * 0.3).toFixed(1)})) * vec2(.75, 1.)) / ${(STAGE.width * 0.6).toFixed(1)}));
  colour = vec4(stone * (.42 + 1.25 * lit), 1.);
}
`;

/** Shows the ground, with the warmth of the amp in the air above hot wires, and the air there trembling. */
export const SHOW_FRAG = /* glsl */ `
${SHARED}
${HERE}
uniform sampler2D uGround;
uniform vec4 uWires[${WIRES}];
uniform float uHeat[${WIRES}];
out vec4 colour;
float far(vec2 p, vec4 w) {
  vec2 d = w.zw - w.xy;
  float t = clamp(dot(p - w.xy, d) / max(dot(d, d), 1e-3), 0., 1.);
  return length(w.xy + d * t - p);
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
  // The amp lights the ground from below the stage when it is pushed.
  c += GLOW * .05 * uHot * exp(-length((p - uAmp.xy) * vec2(.55, 1.)) / 520.);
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
flat ${way} vec4 vEnds, vShape, vWave, vString;
`;

export const WIRE_VERT = /* glsl */ `
${WIRE('out')}
// Its two ends.
in vec4 aEnds;
// How thick, how much a hand is on it, where along it a hand pushes it aside, and how far.
in vec4 aShape;
// How far it swings as plucked, the harmonic a magnet holds, how far that swings, and how hot it is.
in vec4 aWave;
// The colour of its metal, and how much it is wound.
in vec4 aString;
uniform float uShadow;
void main() {
  vec2 d = aEnds.zw - aEnds.xy;
  vLong = max(length(d), .001);
  vec2 t = d / vLong, n = vec2(-t.y, t.x);
  // Room for the wire, its swing, and the light it gives off when hot.
  float pad = aShape.x + aWave.x + aWave.z + abs(aShape.w) + 30. + 60. * aWave.w;
  vOn = vec2(mix(-4., vLong + 4., position.x * .5 + .5), position.y * pad);
  vEnds = aEnds;
  vShape = aShape;
  vWave = aWave;
  vString = aString;
  // A wire held up casts its shadow further.
  gl_Position = place(aEnds.xy + t * vOn.x + n * vOn.y + CAST * uShadow * (1. + 1.6 * step(1.5, aShape.y)));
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
  // It mirrors a dark room: lighter where it faces up, almost black at its sides.
  vec3 c = mix(vec3(.03, .034, .04), vec3(.36, .38, .41), smoothstep(.05, .95, z));
  float w = max(.22, fine);
  c += LAMP * (1.8 * glint(uLamp, p, along, across, a, 90., w) + .3 * glint(uLamp, p, along, across, a, 6., .7));
  c += FILL * (.9 * glint(uFill, p, along, across, a, 140., w) + .12 * glint(uFill, p, along, across, a, 8., .7));
  c += GLOW * uHot * (1.4 * glint(uAmp, p, along, across, a, 60., w) + .25 * glint(uAmp, p, along, across, a, 5., .7));
  return c;
}
void main() {
  float L = vLong, s = clamp(vOn.x / L, 0., 1.), r = vShape.x * .5;
  float fine = .75 / uRatio;
  // Pushed aside by a hand, it runs straight from each post to the hand.
  float at = clamp(vShape.z, .02, .98);
  float c = vShape.w * (s < at ? s / at : (1. - s) / (1. - at));
  // How far it swings here: the note itself bows the whole length, a harmonic in loops with still points between.
  float e = vWave.x * sin(PI * s) + vWave.z * abs(sin(vWave.y * PI * s));
  float y = vOn.y - c;
  float ends = smoothstep(-1.5, .5, vOn.x) * (1. - smoothstep(L - .5, L + 1.5, vOn.x));
  float e2 = sqrt(e * e + fine * fine);
  float covered = cover(y, e2, r + fine * .5) * ends;
  if (uShadow > .5) {
    float soft = cover(y, sqrt(e2 * e2 + 9.), r + 2.5) * ends;
    colour = vec4(0., 0., 0., 1.) * soft * .55;
    return;
  }
  vec2 d = (vEnds.zw - vEnds.xy) / L;
  vec2 across = vec2(-d.y, d.x);
  vec2 p = vEnds.xy + d * vOn.x + across * vOn.y;
  // Still, it is crisp and round. Swinging, its light is smeared over the width it swings through.
  float blur = smoothstep(r * .4, r * 2.5, e);
  float f = fine / r;
  vec3 crisp = steel(clamp(y / r, -1., 1.), p, d, across, f);
  vec3 smeared = (steel(0., p, d, across, 1.) * .5 + steel(.6, p, d, across, 1.) * .25 + steel(-.6, p, d, across, 1.) * .25) * mix(1., .8, blur);
  vec3 col = mix(crisp, smeared, blur);
  // Fine scratches drawn along it catch the light unevenly.
  col *= .9 + .2 * noise(vec2(vOn.x * .35, 3.));
  // A wound string: fine turns of wire round it, slanting a little, catching the light ridge by ridge; lost as it swings.
  float turns = .5 + .5 * sin((vOn.x + .45 * y) * 3.6 / max(fine, .5));
  col *= mix(1., .68 + .45 * turns, vString.w * (1. - blur) * smoothstep(1.4, 3., r * uRatio));
  col *= vString.rgb;
  float h = vWave.w;
  col += glowing(h) * 1.4;
  col += vec3(.55, .6, .66) * .18 * step(.5, vShape.y) * min(vShape.y, 1.);
  // Hot, it lights the air around it.
  float out_ = max(abs(y) - e - r, 0.);
  // It fades out before the edge of what is drawn, so it never shows as a box.
  float pad = vShape.x + vWave.x + vWave.z + abs(vShape.w) + 30. + 60. * h;
  vec3 halo = glowing(h) * (.55 * exp(-out_ / 5.) + .25 * exp(-out_ / 18.)) * ends * (1. - smoothstep(.55, 1., abs(vOn.y) / pad));
  colour = vec4(col * covered + halo * (1. - covered), covered);
}
`;

const POST = (way: 'in' | 'out') => /* glsl */ `
${SHARED}
${way} vec2 vOn;
flat ${way} vec4 vPost;
`;

export const POST_VERT = /* glsl */ `
${POST('out')}
// Where it is, how big, and how much a hand is on it.
in vec4 aPost;
uniform float uShadow;
void main() {
  vPost = aPost;
  // Its shadow runs from its foot, where it stands, to where its top's falls: room for all of it.
  vec2 top = CAST / aPost.z;
  vOn = uShadow > .5 ? position.xy * (1.6 + .5 * length(top)) + top * .5 : position.xy * 1.6;
  gl_Position = place(aPost.xy + vOn * aPost.z);
}
`;

/** A turned steel pin, seen from above, with the wire wound round it. */
export const POST_FRAG = /* glsl */ `
${POST('in')}
uniform float uShadow;
out vec4 colour;
void main() {
  float d = length(vOn), fine = 1.2 / (vPost.z * uRatio);
  if (uShadow > .5) {
    // A peg standing on the ground: its shadow starts at its foot, dark where it touches, and leans away from the lamp to
    // where its top's shadow meets the wire's.
    vec2 top = CAST / vPost.z;
    float along = clamp(dot(vOn, top) / dot(top, top), 0., 1.);
    float r = mix(.7, .95, along);
    float cast_ = (1. - smoothstep(r - .4, r + .45, length(vOn - top * along))) * .62;
    float touch = (1. - smoothstep(.6, .98, d)) * .4;
    colour = vec4(0., 0., 0., 1.) * min(.85, cast_ + touch);
    return;
  }
  float in_ = 1. - smoothstep(1. - fine, 1. + fine, d);
  if (in_ <= 0.) discard;
  vec3 n = vec3(vOn * .85, sqrt(max(0., 1. - .72 * d * d)));
  vec2 p = vPost.xy + vOn * vPost.z;
  vec3 v = vec3(0., 0., 1.);
  float hl = max(dot(n, normalize(normalize(uLamp - vec3(p, 0.)) + v)), 0.);
  float hf = max(dot(n, normalize(normalize(uFill - vec3(p, 0.)) + v)), 0.);
  float ha = max(dot(n, normalize(normalize(uAmp - vec3(p, 0.)) + v)), 0.);
  vec3 c = mix(vec3(.05, .055, .06), vec3(.4, .41, .43), n.z * n.z);
  // A collar, then a domed top.
  float collar = smoothstep(.6, .66, d) * (1. - smoothstep(.8, .86, d));
  c = mix(c, c * .45, collar);
  c += LAMP * (1.6 * pow(hl, 80.) + .2 * pow(hl, 8.)) + FILL * .7 * pow(hf, 80.) + GLOW * uHot * .9 * pow(ha, 40.);
  c += vec3(.5, .55, .6) * .25 * vPost.w;
  c *= strings();
  colour = vec4(c, 1.) * in_;
}
`;

const MAGNET = (way: 'in' | 'out') => /* glsl */ `
${SHARED}
${way} vec2 vOn;
flat ${way} vec4 vMagnet, vMark, vPull;
`;

export const MAGNET_VERT = /* glsl */ `
${MAGNET('out')}
// Where it is, which way its wire runs, and how big.
in vec4 aMagnet;
// Its part's colour, and how much it shows: dimmer when it is not heard.
in vec4 aMark;
// How strongly it is pulling now, and how much a hand is on it.
in vec4 aPull;
uniform float uShadow;
void main() {
  vOn = position.xy * 1.5;
  vMagnet = aMagnet;
  vMark = aMark;
  vPull = aPull;
  float c = cos(aMagnet.z), s = sin(aMagnet.z);
  vec2 q = vOn * aMagnet.w;
  gl_Position = place(aMagnet.xy + vec2(q.x * c - q.y * s, q.x * s + q.y * c) + CAST * uShadow * (1.6 + 1.5 * vPull.y));
}
`;

/** A ferrite block that straddles its wire, with a band of its part's colour across the top. */
export const MAGNET_FRAG = /* glsl */ `
${MAGNET('in')}
uniform float uShadow;
out vec4 colour;
float box(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
void main() {
  vec2 p = vOn;
  // Along its wire it is narrow; across, long.
  float d = box(p, vec2(.5, 1.), .22), fine = 1.4 / (vMagnet.w * uRatio);
  if (uShadow > .5) { colour = vec4(0., 0., 0., 1.) * (1. - smoothstep(-.1, .45, d)) * .65; return; }
  float in_ = 1. - smoothstep(-fine, fine, d);
  if (in_ <= 0.) discard;
  // Its bevelled edge catches the lamp on the side that faces it.
  float edge = 1. - smoothstep(0., .16, -d);
  float c = cos(vMagnet.z), s = sin(vMagnet.z);
  vec2 lean = normalize(vec2(c, s) * p.x + vec2(-s, c) * p.y + 1e-4);
  vec2 toLamp = normalize(uLamp.xy - vMagnet.xy);
  float face = dot(lean, toLamp);
  vec3 col = vec3(.075, .075, .08) * (.9 + .2 * noise(p * 9. + vMagnet.xy));
  col += vec3(.5, .52, .56) * edge * max(0., face) * .55 + vec3(.02) * edge;
  // The band, lit from within while it pulls.
  float band = (1. - smoothstep(.14 - fine, .14 + fine, abs(p.x))) * (1. - smoothstep(.62, .74, abs(p.y)));
  vec3 mark = vMark.rgb * (.55 + .45 * vMark.a);
  col = mix(col, mark * (.7 + .9 * vPull.x), band * .95);
  col += vec3(.5, .55, .6) * .2 * vPull.y;
  float there = .45 + .55 * vMark.a;
  colour = vec4(col * there, there) * in_;
}
`;

const STRUM = (way: 'in' | 'out') => /* glsl */ `
${SHARED}
${way} vec2 vOn;
flat ${way} float vLong;
flat ${way} vec4 vLook, vMove;
`;

export const STRUM_VERT = /* glsl */ `
${STRUM('out')}
// Its two ends: a, where its passes begin, and b.
in vec4 aEnds;
// How it strikes (a place in KINDS), how much it is heard, how much a hand is on it, and how far it has grown.
in vec4 aLook;
// Where along it the shuttle is now and was a moment ago, 0..1, how lately it struck, and something of its own.
in vec4 aMove;
void main() {
  vec2 d = aEnds.zw - aEnds.xy;
  vLong = max(length(d), .001);
  vec2 t = d / vLong, n = vec2(-t.y, t.x);
  vOn = vec2(mix(-26., vLong + 26., position.x * .5 + .5), position.y * 26.);
  vLook = aLook;
  vMove = aMove;
  gl_Position = place(aEnds.xy + t * vOn.x + n * vOn.y);
}
`;

/**
 * A kept strum: a fine line of light along where the hand went, and the shuttle that keeps going along it. Open it is a
 * warm thread; palm-muted, soft dark wool; dead, a dry grey scratch; with a slide, a glass rod with a glint in it.
 */
export const STRUM_FRAG = /* glsl */ `
${STRUM('in')}
out vec4 colour;
void main() {
  float L = vLong, x = vOn.x, y = vOn.y;
  int kind = int(vLook.x + .5);
  float there = vLook.y, hand = vLook.z, grown = vLook.w, flash = vMove.z, seed = vMove.w;
  // It grows out from its middle as it is made.
  float shown = smoothstep(-4., 4., grown * (L * .5 + 8.) - abs(x - L * .5));
  float ends = smoothstep(-2., 6., x) * smoothstep(-2., 6., L - x);
  float su = vMove.x * L, st = vMove.y * L;
  float sd = length(vec2(max(max(min(su, st) - x, x - max(su, st)), 0.), y));
  float lit = (1. + .9 * hand) * (1. + 1.1 * flash);
  vec3 c = vec3(0.);
  float a = 0.;
  if (kind == 1) {
    // Wool: soft and dark, its fibres straying from the line.
    float n = noise(vec2(x * .2, y * .5 + seed * 9.)) - .5;
    float wool = smoothstep(3.4, .4, abs(y + n * 2.4)) * (.75 + .5 * noise(vec2(x * .7, seed)));
    vec3 tone = vec3(.5, .41, .33);
    c = tone * (.34 * wool * lit + .05 * exp(-abs(y) / 7.)) * ends;
    a = .55 * wool * ends;
    c += tone * 1.3 * (exp(-sq(sd / 4.2)) * .9 + exp(-sd / 10.) * .2);
    a += .6 * exp(-sq(sd / 4.2));
  } else if (kind == 2) {
    // Dry grey, broken into short scratches.
    float k = floor(x / 6. + seed * 7.);
    float dash = step(.38, fract(x / 6. + seed * 7.)) * (.45 + .55 * hash(vec2(k, seed)));
    vec3 tone = vec3(.6, .62, .64);
    c = tone * (.75 * exp(-sq(y / .8)) * dash * lit + .04 * exp(-abs(y) / 5.)) * ends;
    a = .2 * exp(-sq(y / .75)) * dash * ends;
    c += tone * (exp(-sq(sd / 1.9)) * 1.1 + exp(-sd / 7.) * .18);
  } else if (kind == 3) {
    // Glass: a bright thin core between the two faint edges of a rod, and a glint that splits into colours where it bends the light.
    vec3 tone = vec3(.74, .9, 1.);
    float rod = exp(-sq(y / .6)) * .42 + exp(-sq((abs(y) - 2.3) / .55)) * .16;
    c = tone * (rod * lit + .07 * exp(-abs(y) / 6.)) * ends;
    a = .1 * rod * ends;
    float g = exp(-sq((x - su) / 22.)) * (1. + flash);
    c += g * vec3(exp(-sq((y - 1.1) / .9)), exp(-sq(y / .9)), exp(-sq((y + 1.1) / .9))) * .75;
    c += vec3(.92, .98, 1.) * (exp(-sq(sd / 1.8)) * 1.2 + exp(-sd / 8.) * .3);
  } else {
    // Open: a warm fine thread of light.
    vec3 tone = vec3(1., .88, .72);
    c = tone * (.55 * exp(-sq(y / .85)) * lit + .12 * exp(-abs(y) / 5.) * lit) * ends;
    a = .12 * exp(-sq(y / .8)) * ends;
    c += vec3(1., .94, .84) * (exp(-sq(sd / 2.1)) * 1.25 + exp(-sd / 9.) * .35);
  }
  float k = shown * there;
  colour = vec4(c * k, min(a, 1.) * k);
}
`;
