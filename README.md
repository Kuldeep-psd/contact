# Contact

A synthesizer you play by hand. It has no keyboard: each of its programs is something to touch, with a sound and a way of playing of its own.

## Grass

A field. The grass is the keyboard, and it has two dimensions.

- **Across** the field climbs the scale one note at a time. **Away** from you climbs in larger steps, so chords are shapes and every direction is a different line.
- Clumps stand on the notes of the scale, so whatever you cross is in tune. To slide between them instead, set **Dragging a held note** to *Bends it* in Tune.
- Near grass sounds close, far grass sounds distant, and left and right are where you hear it.

## Run it

```bash
npm install
npm run dev
```

## Play it

| Do this | and |
| --- | --- |
| Press and move | draws a trail, a line that keeps playing in time. Drag it to shift its notes |
| Press and stay put | holds a note, which keeps evolving |
| Move the mouse without pressing | plays every clump you pass (turn it off with Hover) |
| Turn Trail off, or hold Shift | dragging plays each clump you cross and keeps nothing. Letting go while moving fast throws a gust that plays a few more |
| Hold notes with Wind on | the wind arpeggiates them |
| `Z` `A` `Q` `1` rows | play the field's first four rows; arrows move them |
| `Space`, `Esc` | sustain, stop everything (trails and wind too) |

**Sound**, at the bottom, is a timeline of the last 16 seconds. You, the wind and each trail have a track of their own, with note names where notes begin, a bright mark where a trail comes round, a level meter, and M and S to mute or solo it. Beside them is the sound at this moment: its wave and spectrum, and the five layers it is made of (waves, strings, halo, echo, reverb).

MIDI keyboards connect from **Tune** (velocity, aftertouch, pitch wheel ±2, sustain pedal, mod wheel and CC 74 for brightness). **Record** saves a 24-bit WAV.

## How it is put together

| | |
| --- | --- |
| `src/synth/` | The sound. Runs entirely on the audio thread. `voice.ts` is one blade: a morphing wavetable pad and a pair of blown, plucked strings. `engine.ts` mixes voices into the ensemble, grain cloud, echo, reverb and limiter. |
| `dsp/` | The reverb, written in [Faust](https://faust.grame.fr) and compiled to `src/synth/reverb.wasm` with `npm run dsp`. Only needed after editing it. |
| `src/grass/field.ts` | The keyboard: which pitch lives where. Change this to change the layout. |
| `src/grass/wind.ts`, `trails.ts` | What plays by itself. `gust.ts` is the wind both the picture and the sound read. |
| `src/grass/sway.ts`, `scene.ts`, `shaders.ts` | Motion and drawing. |
| `src/player.ts` | Turns hands, keys and MIDI into notes. |
| `src/settings.ts`, `panel.ts` | Every default, and the Tune panel. |

```bash
npm test         # tuning, aliasing, limiter, clicks, stuck notes, trails, wind
npm run render   # writes phrases to renders/*.wav without a browser
npm run build    # static site in dist/
```

Built on three.js, tonal and webmidi. The reverb is Julian Parker's jpverb from the Faust libraries (MIT).
