import { DECK, LANES } from './deck';

/** Splices a loop can show. */
export const SPLICES = 16;
/** Points printed on the tape for each beat, and so how wide the print is: four bars of them. */
export const PRINT = 64;
export const PRINT_WIDTH = PRINT * 16;
/** Rows of print: one a lane, and one for a piece in the hand. */
export const PRINT_ROWS = LANES + 1;
export const HANDS = 4;

const f = (x: number) => x.toFixed(3);
const COMMON = /* glsl */ `
precision highp float;
uniform vec2 uRes, uFrom;
uniform float uRatio;
const float PI = 3.14159265;
// The lamp, up and to the left, in the stage's units (y goes down).
const vec3 LIGHT = normalize(vec3(-.35, -.6, .72));
#define HEAD ${f(DECK.head)}
#define TOP ${f(DECK.top)}
#define PITCH ${f(DECK.pitch)}
#define R ${f(DECK.r)}
#define W ${f(DECK.tape / 2)}
#define BEAT ${f(DECK.beat)}
// A reel's flange, just wider than the tape going round it. The head, outside the tape where it goes round the first reel,
// and the metal plate it stands on.
#define FLANGE (R + W + ${f(DECK.tape * 0.14)})
#define HEAD_W ${f(DECK.tape * 1.05)}
#define HEAD_H ${f(DECK.tape * 1.9)}
#define HEAD_X (HEAD - R - W - HEAD_W * .5 - .5)
#define PLATE (HEAD + R + ${f(DECK.tape * 1.1)})
float sq(float x) { return x * x; }
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(.1031, .103, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
// Where a pixel is on the stage, which keeps its shape in any window.
vec2 onStage() { return vec2(gl_FragCoord.x, uRes.y * uRatio - gl_FragCoord.y) / uRatio + uFrom; }
`;

export const FULL_VERT = /* glsl */ `
void main() { gl_Position = vec4(position.xy, 0., 1.); }
`;

/** The ground: the machine's face, pale paint under a lamp, and on the left its plate, brushed aluminium. It stands still, so it is drawn once. */
export const GROUND_FRAG = /* glsl */ `
${COMMON}
out vec4 colour;
// How far outside the plate a point is, below 0 inside it. It runs on past the left of the stage.
float plate(vec2 p) {
  vec2 b = abs(p - vec2(-400., TOP + ${LANES}. * PITCH * .5)) - vec2(PLATE + 400., ${LANES}. * PITCH * .5 + 26.) + 18.;
  return length(max(b, 0.)) + min(max(b.x, b.y), 0.) - 18.;
}
void main() {
  vec2 p = onStage();
  float px = 1. / uRatio;
  // One warm lamp above and to the left, and the room falling off from it.
  vec2 lamp = (p - uFrom - uRes * vec2(.3, -.1)) / max(uRes.x, uRes.y);
  float lit = exp(-1.1 * dot(lamp, lamp));
  // Paint, with the least tooth to it.
  vec3 c = mix(vec3(.66, .645, .625), vec3(.915, .903, .882), lit) * (.988 + .024 * noise(p * .9));
  float d = plate(p);
  c *= 1. - .3 * smoothstep(16., -6., plate(p - vec2(3., 7.)));
  float brush = noise(vec2(p.x / 70., p.y * 1.3)) * .6 + noise(vec2(p.x / 14., p.y * 2.3)) * .4;
  vec3 metal = mix(vec3(.58, .575, .568), vec3(.835, .83, .82), lit) * (.98 + .04 * brush);
  // Its edge is broken: bright towards the lamp, dark away from it.
  float up = plate(p + vec2(0, 1)) - plate(p - vec2(0, 1));
  metal -= smoothstep(1.6 + px, .4, -d) * up * .07;
  c = mix(c, metal, smoothstep(px * .7, -px * .7, d));
  colour = vec4(c + (hash(gl_FragCoord.xy) - .5) / 255., 1.);
}
`;

/** Everything that moves: the loops of tape, their reels and heads, and what hands do with them. */
export const DECK_FRAG = /* glsl */ `
${COMMON}
uniform sampler2D uGround, uPrint;
uniform float uTime;
// For each lane: how many beats its loop is (0 if none), which beat of it is at the head, how loud it is, how chosen.
uniform vec4 uLane[${LANES}];
// And how fast it goes, how hard a hand holds it, how much it flutters, and how much it is pointed at.
uniform vec4 uMove[${LANES}];
uniform vec3 uColour[${LANES}];
uniform float uSplice[${LANES * SPLICES}];
uniform float uSplices[${LANES}];
// A piece in the hand: where, how many beats, how much it is there. The piece a tap would turn round: lane, from, beats. One that is
// turning: the same, and how far round it is, from -1 to 1.
uniform vec4 uPiece, uLit, uTurned;
// A new loop as it is being made: lane, beats, how much. A knife's stroke, and how fresh it is.
uniform vec4 uGhost, uBlade;
uniform float uBladeThere;
uniform vec4 uHands[${HANDS}];
out vec4 colour;

float run_(float beats) { return max(0., (beats * BEAT - 2. * PI * R) * .5); }

// The nearest point of a loop's path: how far outside it, how far along from the head, how long a run is, and which part it is on.
vec4 nearest(float beats, float yc, vec2 p, out vec2 dir) {
  float l = run_(beats), q = PI * R * .5;
  if (p.x <= HEAD || p.x >= HEAD + l) {
    bool right = p.x >= HEAD + l && p.x > HEAD;
    vec2 d = p - vec2(right ? HEAD + l : HEAD, yc);
    float a = atan(d.y, d.x);
    dir = vec2(sin(a), -cos(a));
    float s = right ? q + l + (PI * .5 - a) * R : a >= 0. ? (PI - a) * R : 4. * q + 2. * l - (a + PI) * R;
    return vec4(length(d) - R, s, l, 0.);
  }
  if (p.y < yc) { dir = vec2(-1, 0); return vec4(yc - R - p.y, 3. * q + l + HEAD + l - p.x, l, 1.); }
  dir = vec2(1, 0);
  return vec4(p.y - yc - R, q + p.x - HEAD, l, 2.);
}

// The tape: black and glossy, a hair cupped, so the lamp runs along it as a line that moves across it as it bends. 'p' is where
// it is on the stage, where the lamp stays while the tape goes by, and 'across' runs -1..1 from the inside edge out.
vec3 gloss(float across, vec2 dir, vec2 p, float px) {
  float tilt = dot(vec2(-dir.y, dir.x), LIGHT.xy);
  float line = tilt * 1.24 + .012 * sin(p.x * .013 + p.y * .05);
  float lamp = .3 + .7 * exp(-sq((p.x - 640.) / 640.));
  vec3 c = vec3(.04, .038, .039) + .17 * sq(smoothstep(.95, 0., abs(across - line))) * lamp;
  c += vec3(1., .98, .94) * .88 * smoothstep(.07 + px * .8 / W, .035, abs(across - line)) * lamp;
  return c;
}

// What is on it, as an editor would draw it: mirrored about the middle, a fine peak every couple of units under the loudness that
// is printed there, brighter at its heart. Bar marks are ticks at the edges.
// Of a piece that is turned round the back is up: the colour is the tape's, and the print is black.
vec3 sounding(vec3 c, vec3 tint, float across, float u, float row, float turned, float px) {
  const float FINE = ${f(Math.round(DECK.beat / 1.5))};
  vec2 on = texture(uPrint, vec2(u * ${f(PRINT)} / ${f(PRINT_WIDTH)}, (row + .5) / ${f(PRINT_ROWS)})).rg;
  float loud = on.r, back = abs(step(.5, on.g) - turned);
  c += back * tint * .8 * (1. - c);
  float there = smoothstep(.03, .08, loud);
  loud = .9 * pow(loud, .62);
  float at = u * FINE, i = floor(at);
  // Where a pixel is wider than a peak, only what they come to together.
  float fine = .62 * smoothstep(1.6, .8, px * FINE / BEAT);
  float slow = .72 + .28 * noise(vec2(at * .19, row * 9.));
  float h0 = hash(vec2(i, row)), h1 = hash(vec2(i + 1., row));
  float peak = loud * slow * (.69 + fine * (mix(h0, h1, at - i) - .5));
  // How steep its outline is here, so that it is as sharp on a slope as on top.
  float steep = loud * slow * fine * (h1 - h0) * W * FINE / BEAT;
  float off = (peak - abs(across)) * W / sqrt(1. + steep * steep);
  c = mix(c, mix(tint, vec3(.05), back), smoothstep(-px * .6, px * .6, off) * there);
  c = mix(c, mix(mix(tint, vec3(1), .35), vec3(.02), back), smoothstep(-px, px, (loud * slow * slow * .36 - abs(across)) * W) * there);
  float bar = abs(mod(u + 2., 4.) - 2.) * BEAT;
  return mix(c, vec3(.93, .91, .87), smoothstep(.6 + px, .6, bar) * smoothstep(.72, .76, abs(across)) * .6);
}

// Splicing tape over each joint: pale, but for where the loop was closed, which is the colour of its part.
vec3 spliced(vec3 c, float u, float side, float beats, int lane, float px) {
  int n = int(uSplices[lane]);
  for (int k = 0; k < ${SPLICES}; k++) {
    if (k >= n) break;
    float d = (mod(u - uSplice[lane * ${SPLICES} + k] + beats * .5, beats) - beats * .5) * BEAT;
    float wide = W * (k == 0 ? .62 : .8);
    vec3 tint = k == 0 ? uColour[lane] : vec3(.87, .85, .8);
    c = mix(c, tint * (1.04 - .12 * side / W), smoothstep(px, -px, abs(d) - wide));
    c = mix(c, vec3(.05), smoothstep(.5 + px, .4, abs(d - side * .4)) * step(abs(d), wide) * .8);
  }
  return c;
}

// A reel is two flanges with the tape wound between them. First the tape, on edge, seen through the openings: near-black, each turn
// a fine ring, with the lamp across it in the bow that wound tape has.
vec3 wound(vec3 c, vec2 q, float size, float px) {
  float d = length(q);
  float a = smoothstep(px, -px, d - min(R + W, size - 1.));
  if (a <= 0.) return c;
  float bow = pow(abs(dot(q / max(d, 1e-3), normalize(LIGHT.xy))), 6.);
  float turns = noise(vec2(d * 1.1, 3.)) * .65 + noise(vec2(d * .45, 8.)) * .35;
  vec3 t = vec3(.06, .057, .056) + vec3(1., .97, .93) * (.34 * bow + .1) * sq(turns);
  return mix(c, t, a);
}

// How far outside a flange's metal a point is: a rim, three arms that widen to it and a middle, with wide openings between them, rounded at their corners.
float metalOf(vec2 q, float turn, float size) {
  float d = length(q);
  float a = mod(atan(q.y, q.x) - turn + PI / 3., PI * 2. / 3.) - PI / 3.;
  float arm = abs(d * sin(a));
  float k = size * .1;
  vec2 b = vec2(max(size * .4 - d, d - size * .86), size * .07 + d * .115 - arm) + k;
  float opening = length(max(b, 0.)) + min(max(b.x, b.y), 0.) - k;
  return max(d - size, -opening);
}
// Then the flange over it, satin metal, turned, so the lamp stays in it as the arms go round.
vec3 flange(vec3 c, vec2 q, float turn, float size, float px) {
  float d = length(q);
  if (d > size + 8.) return c;
  c *= 1. - .5 * smoothstep(1.5, -1.5, metalOf(q - vec2(1.6, 2.6), turn, size)) * step(d, size);
  float m = metalOf(q, turn, size);
  float a = smoothstep(px * .7, -px * .7, m);
  if (a <= 0.) return c;
  vec2 n = q / max(d, 1e-3);
  float bow = dot(n, normalize(LIGHT.xy));
  vec3 metal = vec3(.76, .755, .745) + vec3(.15, .148, .142) * (bow * bow * 2. - 1.);
  // Its edges, broken: one gradient for the rim, the arms and the openings alike.
  vec2 g = vec2(metalOf(q + vec2(.5, 0), turn, size) - metalOf(q - vec2(.5, 0), turn, size), metalOf(q + vec2(0, .5), turn, size) - metalOf(q - vec2(0, .5), turn, size));
  metal += .22 * dot(g, normalize(LIGHT.xy)) * smoothstep(.7 + px, .2, -m);
  // The hole in its middle, and the spindle it sits on, whose three keys turn it.
  float b = mod(atan(q.y, q.x) - turn, PI * 2. / 3.) - PI / 3.;
  float key = max(abs(d * sin(b)) - size * .04, d - size * .215);
  metal = mix(metal, vec3(.12), smoothstep(px * .7, -px * .7, min(d - size * .155, key)));
  metal = mix(metal, vec3(.68), smoothstep(px * .7, -px * .7, d - size * .095));
  return mix(c, metal, a);
}
// The bare hub of a lane with nothing on it.
vec3 hub(vec3 c, vec2 q, float px) {
  float size = R * .52, d = length(q);
  vec2 n = q / max(d, 1e-3);
  float bow = dot(n, normalize(LIGHT.xy));
  vec3 metal = vec3(.71, .705, .695) + .07 * (bow * bow * 2. - 1.) + .16 * bow * smoothstep(size - 1.6 - px, size - .4, d);
  metal = mix(metal, vec3(.3), smoothstep(px, -px, d - size * .32));
  metal = mix(metal, vec3(.66), smoothstep(px, -px, d - size * .19));
  return mix(c, metal, smoothstep(px * .7, -px * .7, d - size));
}

// The head: polished, with its gap facing the tape, which warms a little with what it reads.
vec3 head(vec3 c, vec2 q, float level, float idle, float px) {
  vec2 b = abs(q) - vec2(HEAD_W, HEAD_H) * .5 + 3.;
  float d = length(max(b, 0.)) + min(max(b.x, b.y), 0.) - 3.;
  float a = smoothstep(px * .7, -px * .7, d);
  if (a <= 0.) return c;
  float y = q.y / HEAD_H + .5;
  vec3 steel = mix(vec3(.93, .92, .9), vec3(.42, .415, .41), smoothstep(.1, .95, y));
  steel += .12 * smoothstep(.04 + px / HEAD_H, .02, abs(y - .27));
  steel += .12 * smoothstep(1.2 + px, .2, -d) * (y < .5 ? 1. : -1.);
  steel = mix(steel, vec3(.72), idle * .45);
  float gap = smoothstep(1.5 + px, 1.2, abs(q.x - HEAD_W * .5 + 3.4)) * smoothstep(HEAD_H * .3 + px, HEAD_H * .3, abs(q.y));
  steel = mix(steel, vec3(.07) + vec3(1., .5, .16) * sqrt(level), gap);
  return mix(c, steel, a);
}

// Where a loop's two reels are, and how large: small if they would touch. One too short for two has one, in the middle.
vec3 reels(float runs) {
  return runs > R * .6 ? vec3(HEAD, HEAD + runs, min(FLANGE, runs * .5 - 1.)) : vec3(vec2(HEAD + runs * .5), FLANGE);
}
// The shadow of a lane's tape, reels and head, down and to the right.
float shadow(int lane, vec2 p) {
  if (lane < 0 || lane >= ${LANES}) return 0.;
  float yc = TOP + PITCH * (float(lane) + .5), beats = uLane[lane].x;
  p -= vec2(3., 5.) * (R / 30.);
  vec2 b = abs(p - vec2(HEAD_X, yc)) - vec2(HEAD_W, HEAD_H) * .5 + 3.;
  float d = length(max(b, 0.)) + min(max(b.x, b.y), 0.) - 3.;
  if (beats <= 0.) return max(smoothstep(4., -4., d), smoothstep(4., -4., length(p - vec2(HEAD, yc)) - R * .52)) * .32;
  vec2 dir;
  vec3 at = reels(run_(beats));
  d = min(d, abs(nearest(beats, yc, p, dir).x) - W);
  d = min(d, min(length(p - vec2(at.x, yc)), length(p - vec2(at.y, yc))) - at.z);
  return smoothstep(6., -5., d) * .5;
}

void main() {
  vec2 p = onStage();
  float px = 1. / uRatio;
  vec3 c = texture(uGround, gl_FragCoord.xy / (uRes * uRatio)).rgb;
  int lane = int(floor((p.y - TOP) / PITCH));
  bool inside = lane >= 0 && lane < ${LANES};
  // Shadows first: this lane's, and what falls into it from the one above.
  c *= 1. - max(shadow(lane, p), shadow(lane - 1, p));
  if (inside) {
    float yc = TOP + PITCH * (float(lane) + .5);
    vec4 l = uLane[lane], m = uMove[lane];
    float beats = l.x;
    bool here = beats > 0.;
    float idle = here ? 0. : 1.;
    vec2 dir;
    float runs = here ? run_(beats) : 0.;
    vec3 at = reels(runs);
    float size = at.z;
    bool two = at.y > at.x;
    vec2 near = vec2(at.x, yc), far = vec2(at.y, yc);
    // A whole number of turns to a loop, so that nothing jumps where it closes.
    float turn = -2. * PI * max(1., floor(beats + .5)) * l.y / max(beats, 1.) + float(lane) * .8;
    if (here) {
      c = wound(c, p - near, size, px);
      if (two) c = wound(c, p - far, size, px);
      vec4 n = nearest(beats, yc, p, dir);
      float side = n.x;
      // Flutter: the free runs shiver a little as they go, most in the middle, not at all where they touch a reel.
      if (n.w > 0. && runs > 1.) {
        float t = n.w == 1. ? (HEAD + runs - p.x) / runs : (p.x - HEAD) / runs;
        side += m.z * sin(t * 3.14159) * sin(n.y * .05 - uTime * 21. * m.x) * W * .06;
      }
      float a = smoothstep(px * .7, -px * .7, abs(side) - W);
      if (a > 0.) {
        float u = mod(l.y - n.y / BEAT, beats);
        vec3 t = gloss(side / W, dir, p, px) + .09 * l.w;
        float turned = 0.;
        // A piece being turned round goes end over end where it is, so it is short in the middle of it, and nothing is beside it.
        if (int(uTurned.x) == lane && u >= uTurned.y && u < uTurned.y + uTurned.z) {
          float mid = uTurned.y + uTurned.z * .5, off = (u - mid) / uTurned.w;
          a *= smoothstep(px, -px, (abs(u - mid) - abs(uTurned.w) * uTurned.z * .5) * BEAT);
          u = mid + clamp(off, -uTurned.z * .499, uTurned.z * .499);
          turned = step(uTurned.w, 0.);
        }
        t = sounding(t, uColour[lane], side / W, u, float(lane), turned, px);
        // The piece a tap would turn round, lit and with an edge to it.
        if (int(uLit.x) == lane && u >= uLit.y && u < uLit.y + uLit.z) {
          float in_ = min(min(u - uLit.y, uLit.y + uLit.z - u) * BEAT, W - abs(side));
          t = mix(t + .1, vec3(1., .98, .94), smoothstep(2. + px, 2., in_));
        }
        t = spliced(t, u, side, beats, lane, px);
        c = mix(c, t, a);
      }
      c = flange(c, p - near, turn, size, px);
      if (two) c = flange(c, p - far, turn + 1.1, size, px);
    } else c = hub(c, p - near, px);
    // A new loop, as it would be.
    if (uGhost.z > 0. && int(uGhost.x) == lane) {
      vec4 g = nearest(uGhost.y, yc, p, dir);
      float a = smoothstep(W + px, W - px, abs(g.x));
      float rim = smoothstep(1.4 + px, .2, abs(abs(g.x) - W + .8));
      float dash = step(.45, fract(g.y / (W * 2.2)));
      c = mix(c, vec3(.1, .095, .09), uGhost.z * (a * .16 + rim * dash * .7));
    }
    c = head(c, p - vec2(HEAD_X, yc), here ? l.z : 0., idle, px);
  }
  // Hands pressing on the tape: a fingertip's soft shadow, and a ring of light where it presses.
  for (int k = 0; k < ${HANDS}; k++) {
    vec4 h = uHands[k];
    if (h.z <= 0.) continue;
    float d = length(p - h.xy);
    c *= 1. - .35 * h.z * smoothstep(W * 3.2, W * .8, length(p - h.xy - vec2(3, 6) * (W / 8.)));
    c = mix(c, vec3(.1), h.z * .5 * smoothstep(2.6 + px, 1., abs(d - W * 1.7)));
    c = mix(c, vec3(1., .98, .94), h.z * smoothstep(1. + px, .4, abs(d - W * 1.7)));
  }
  // A piece in the hand, lifted, so its shadow falls further. It is shown as long as it is, up to a bar.
  if (uPiece.w > 0.) {
    float half_ = min(uPiece.z, 4.) * BEAT * .5;
    vec2 q = p - uPiece.xy;
    vec2 s = q - vec2(9., 16.) * (W / 8.);
    float fall = smoothstep(W + 10., W - 3., abs(s.y)) * smoothstep(half_ + 10., half_ - 3., abs(s.x));
    c *= 1. - .5 * fall * uPiece.w;
    float a = smoothstep(W + px, W - px, abs(q.y)) * smoothstep(px, -px, abs(q.x) - half_);
    if (a > 0.) {
      float u = (q.x + half_) / (2. * half_) * min(uPiece.z, 4.);
      vec3 t = sounding(gloss(-q.y / W, vec2(-1, 0), p, px) + .05, vec3(.87, .85, .8), -q.y / W, u, ${f(LANES)}, 0., px);
      // Its cut ends, square, with a little splicing tape still on them.
      t = mix(t, vec3(.87, .85, .8), smoothstep(px, -px, half_ - abs(q.x) - W * .4));
      c = mix(c, t, a * uPiece.w);
    }
  }
  // The stroke of a knife.
  if (uBladeThere > 0.) {
    vec2 ab = uBlade.zw - uBlade.xy, ap = p - uBlade.xy;
    float t = clamp(dot(ap, ab) / max(dot(ab, ab), 1e-3), 0., 1.);
    float d = length(ap - ab * t);
    c = mix(c, vec3(.1), uBladeThere * smoothstep(2.6 + px, 1., d) * (.15 + .45 * t));
    c = mix(c, vec3(1., .98, .94), uBladeThere * smoothstep(1. + px, .2, d) * (.25 + .75 * t));
  }
  colour = vec4(c, 1.);
}
`;
