/** Chords that light the cloth at once. */
export const LIGHTS = 12;

/** The cloth is a coarse sheet of points. This draws a smooth surface through them, and works out how it faces as it goes. */
export const SILK_VERT = /* glsl */ `
precision highp float;
uniform highp sampler2D uCloth;
uniform vec2 uRes, uGrid;
uniform vec2 uSpan, uBefore, uSlack;
uniform float uDeep;
out vec2 vOn, vAt;
out vec3 vFace, vDown;
out float vHigh;
out vec2 vLong;

vec4 weights(float t) { float s = 1. - t; return vec4(s * s * s, 3. * t * t * t - 6. * t * t + 4., 3. * s * s * s - 6. * s * s + 4., t * t * t) / 6.; }
vec4 slopes(float t) { float s = 1. - t; return vec4(-s * s, 3. * t * t - 4. * t, -3. * s * s + 4. * s, t * t) * .5; }

void main() {
  vec2 g = position.xy * (uGrid - 1.);
  vec2 cell = min(floor(g), uGrid - 2.), f = g - cell;
  vec4 wx = weights(f.x), wy = weights(f.y), sx = slopes(f.x), sy = slopes(f.y);
  vec3 p = vec3(0.), across = vec3(0.), down = vec3(0.);
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
    vec3 q = texelFetch(uCloth, ivec2(clamp(cell + vec2(i, j) - 1., vec2(0.), uGrid - 1.)), 0).xyz;
    p += q * wx[i] * wy[j];
    across += q * sx[i] * wy[j];
    down += q * wx[i] * sy[j];
  }
  // Up the screen is up from here on.
  across.y = -across.y;
  down.y = -down.y;
  vFace = cross(down, across);
  vDown = down;
  vHigh = p.z;
  vOn = position.xy * uSpan - uBefore;
  // How much longer than it should be each thread is here: those that run across, and those that run down.
  vLong = vec2(length(across), length(down)) * (uGrid - 1.) / (uRes * uSpan * uSlack);
  vAt = p.xy / uRes;
  vec2 at = vAt * 2. - 1.;
  gl_Position = vec4(at.x, -at.y, clamp(-p.z / uDeep, -1., 1.), 1.);
}
`;

export const SILK_FRAG = /* glsl */ `
precision highp float;
uniform vec2 uRes;
uniform float uBands, uTime, uFront, uGust, uCell, uHover;
// Where each chord is held on the cloth, how loud it is and how open.
uniform vec4 uLights[${LIGHTS}];
uniform float uTonic[16];
in vec2 vOn, vAt;
in vec3 vFace, vDown;
in float vHigh;
in vec2 vLong;
out vec4 colour;

float sq(float x) { return x * x; }
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(.1031, .103, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + 1.), f.x), f.y);
}
// The dyes, from the lowest chord to the highest.
vec3 dye(float t) {
  vec3 a = vec3(.135, .03, .115), b = vec3(.36, .045, .15), c = vec3(.66, .14, .16), d = vec3(.8, .34, .2), e = vec3(.83, .57, .36);
  t = clamp(t, 0., 1.) * 4.;
  return t < 1. ? mix(a, b, t) : t < 2. ? mix(b, c, t - 1.) : t < 3. ? mix(c, d, t - 2.) : mix(d, e, t - 3.);
}

void main() {
  vec3 n = normalize(vFace);
  if (n.z < 0.) n = -n;
  vec3 down = normalize(vDown);
  vec3 across = normalize(cross(down, n));

  // Each chord is its own dye, and the dyes have run into each other a little.
  vec2 thread = vOn * uRes;
  float run = (noise(thread * vec2(.02, .006)) - .5) * .22;
  float band = clamp(vOn.x, 0., .9999) * uBands;
  float which = floor(band), into = band - which;
  float t = which + smoothstep(.0, .2, into + run * .5) * .5 + smoothstep(.8, 1., into + run * .5) * .5 - .5 + .5;
  vec3 base = dye(t / uBands);
  base *= .94 + .12 * noise(thread * vec2(.9, .05)) * noise(thread * vec2(.05, 1.1));

  vec3 sun = normalize(vec3(-.55, .62, .56)), sky = normalize(vec3(.75, .15, .5)), eye = vec3(0., 0., 1.);
  float facing = dot(n, sun);
  float soft = sq(.5 + .5 * facing);
  // Down in a fold less light arrives.
  float deep = smoothstep(-2.2, 1.6, vHigh / uCell);
  vec3 c = base * (.08 + .6 * soft) * mix(.5, 1., deep);

  // Silk shines along its threads: a long gleam where they turn to face the light, sharper one way than the other.
  vec3 h1 = normalize(sun + eye), h2 = normalize(sky + eye);
  float warp = pow(max(0., 1. - sq(dot(down, h1))), 26.) * pow(max(0., 1. - sq(dot(across, h1))), 9.);
  float weft = pow(max(0., 1. - sq(dot(across, h2))), 15.) * pow(max(0., 1. - sq(dot(down, h2))), 5.);
  float slub = .86 + .28 * noise(thread * vec2(.035, 1.3));
  vec3 gleam = mix(base * 1.7 + vec3(.1, .07, .06), vec3(1., .83, .68), .34);
  c += gleam * warp * slub * .78 * mix(.4, 1., deep);
  c += mix(base, vec3(.45, .34, .62), .55) * weft * .3;
  // The two threads are dyed apart, so it changes colour where it turns away.
  float turn = 1. - n.z;
  c += mix(base, vec3(.3, .16, .5), .6) * turn * turn * .5 * (.35 + .65 * soft);

  // A soft lamp hangs behind it. One layer of silk lets the light through in its own colour, and the more it is turned away the
  // more cloth there is to get through, so the folds stay dark and the light moves over them as they move.
  vec2 off = (vAt - vec2(.5, .42)) * vec2(1., .9);
  float lamp = .05 + .95 * exp(-dot(off, off) * 9.);
  float thin = min(1.35, max(1., vLong.x) * max(1., vLong.y)) * exp(-3.2 * (1. / max(n.z, .12) - 1.)) * mix(.55, 1., deep);
  float weave = .94 + .12 * noise(thread * vec2(1.1, .04)) * (.5 + noise(thread * vec2(.05, 1.2)));
  c += ((base * 1.2 + sqrt(base) * .2) * lamp + vec3(.3, .17, .09) * exp(-dot(off, off) * 24.)) * vec3(1., .9, .78) * thin * weave;

  // A gold thread between one chord and the next, double beside the key note. Finer ones for the voicings.
  float px = fwidth(band) + 1e-5, py = fwidth(vOn.y * 5.) + 1e-5;
  int at = int(which);
  float edge = min(into, 1. - into);
  float key = into < .5 ? max(uTonic[at], at > 0 ? uTonic[at - 1] : 0.) : max(uTonic[at], at < 15 ? uTonic[at + 1] : 0.);
  // A thread that is pulled gets thinner.
  vec2 fine = 1. / pow(max(vLong, 1.), vec2(2.5));
  float seam = (1. - smoothstep(.3, 1.3, edge / px / fine.y)) * step(.5, band) * step(band, uBands - .5);
  seam += key * (1. - smoothstep(.3, 1.2, abs(edge - 6. * uBands / uRes.x) / px)) * step(.5, band) * step(band, uBands - .5);
  float level = fract(vOn.y * 5.);
  float rung = (1. - smoothstep(.2, 1.1, min(level, 1. - level) / py)) * step(.1, vOn.y) * step(vOn.y, .9);
  vec3 gold = vec3(.95, .68, .36) * (.16 + .7 * soft + 1.1 * warp);
  c = mix(c, gold, clamp(seam * .62 + rung * .13, 0., 1.));

  // What sounds is lit from behind, and the light spreads along the threads.
  vec3 glow = vec3(0.);
  for (int i = 0; i < ${LIGHTS}; i++) {
    vec4 l = uLights[i];
    if (l.z <= .001) continue;
    vec2 d = (vOn - l.xy) * uRes / uCell;
    float far = length(d * vec2(1., .72));
    glow += mix(vec3(1., .42, .24), vec3(1., .72, .42), l.w) * l.z * (exp(-far * .26) * .62 + exp(-far * far * .05) * .38);
  }
  c += glow * (base * 1.5 + .1) * (.42 + .58 * soft);
  // The band a press would take.
  c *= 1. + .16 * step(0., uHover) * (1. - step(.5, abs(which - uHover)));
  // The breeze carries a little light with it.
  // It leaves on the right as it comes in on the left.
  float gone = vOn.x - uFront;
  c *= 1. + uGust * .34 * exp(-sq((gone - floor(gone + .5)) * 9.));

  c = c / (1. + max(vec3(0.), c - .72) * .85);
  c += (hash(gl_FragCoord.xy + fract(uTime) * 91.) - .5) / 190.;
  colour = vec4(c, 1.);
}
`;
