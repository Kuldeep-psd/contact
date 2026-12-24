# Contact

A synthesizer you play by hand. It has no keyboard: each of its programs is something to touch, with a sound and a way of playing of its own. Change program from its name, top left. Each keeps its own key, scale, tuning, tempo and volume.

## Grass

A field. The grass is the keyboard, and it has two dimensions.

- **Across** the field climbs the scale one note at a time. **Away** from you climbs in larger steps, so chords are shapes and every direction is a different line.
- Clumps stand on the notes of the scale, so whatever you cross is in tune. To slide between them instead, turn Trail off and set **Drag without Trail** to *Bends it* in Tune.
- Near grass sounds close, far grass sounds distant, and left and right are where you hear it.

| Do this | and |
| --- | --- |
| Press and move | draws a trail, a line that keeps playing in time. Drag it to shift its notes |
| Press and stay put | holds a note, which keeps evolving, and leaves it as a trail when you let go. Move off first and the trail is a line that begins with that note, held as long |
| Move the mouse without pressing | plays every clump you pass (turn it off with Hover) |
| Turn Trail off, or hold Shift | dragging plays each clump you cross and keeps nothing. Letting go while moving fast throws a gust that plays a few more |
| Hold notes with Wind on | the wind arpeggiates them |
| Press a trail's × | removes it. Up to eight; a ninth takes the place of the first |
| The four rows of letter and number keys | play the field's first four rows; arrows move them |

## Ice

Sheets of ice on still water, seen from above. Big ones are low, small ones high. The frost on each is drawn by its own partials, as sand is on a ringing plate.

| Do this | and |
| --- | --- |
| Rub a sheet | it sings. Faster is louder, nearer the edge is brighter. Lift and it rings on; stay still and it closes |
| Tap a sheet | it rings and sends out a wave, and the others answer as it reaches them. Distance is time |
| Leave Keep on | what you play stays on the sheet and comes round at the same moment of the bar, waves and all. Tap again elsewhere in the bar to add a note, or rub to replace it. Up to eight parts; a ninth takes the place of the first |
| Rest a finger on a sheet until it is quiet, or press its × | takes off what was kept there |
| Turn Keep off, or hold Shift | plays over what is there and keeps nothing |
| Start on the water and move | pushes sheets about. Those that meet ring. **Tidy** puts them back |
| Press and hold the water | quiets everything until you let go, then it comes back in time |
| The four rows of letter and number keys | play the scale, an octave a row; arrows move them |

## Silk

A hanging sheet of cloth. Each band across it is a chord, low on the left and high on the right, and the higher up you take hold the higher it is voiced. The chords are stacked out of the scale, so whatever is pinned goes together.

| Do this | and |
| --- | --- |
| Pull the cloth | its chord opens: louder, with more notes. Upwards it sings "ah", downwards "oo". Silk does not stretch: it comes along until it is taut and its threads draw thin, and then the chord is fully open |
| Tap it | the chord swells once and fades |
| Leave Pin on and let go | the fold stays, and goes on sounding. Up to eight |
| Take hold of a pin | changes its chord's loudness and vowel. Bring it back to where it came from, or press its ×, and it is out |
| Turn Pin off, or hold Shift | the cloth falls back when you let go |
| Leave Breeze on | a breeze crosses the cloth in time. It draws a soft note from each band, out of what is pinned if anything is, and each pinned chord swells as it passes |
| The four rows of letter and number keys | play single notes over the chords, an octave a row; arrows move them |

## Beads

Beads of wood, glass and metal fall on brass lines that you draw. Where one lands is its note, low on the left and high on the right, and how it bounces is the beat. Every landing falls on a sixteenth (or a triplet, or wherever it falls: **Landings** in Tune).

| Do this | and |
| --- | --- |
| Draw a line | beads bounce on it |
| Take hold of a line by an end, or by the middle | tilts it, or moves it, and the beat changes |
| Tap a line | strikes it. Push its ends together, or press its ×, and it is gone |
| Tap the wall with Stream on | a stream of beads falls from there in time. Up to eight |
| Tap where a stream comes out | changes how often a bead falls. Drag it to move it, and press its × to remove it |
| Turn Stream off, or hold Shift | a tap drops one bead |
| Press **Glass beads** | changes what new beads are made of: wood thuds an octave lower, and metal is small bells an octave higher |
| The four rows of letter and number keys | strike notes, an octave a row; arrows move them |

## Ink

Drops of ink in a dish of water. Each is a tone that goes on sounding, low on the left and high on the right, and the whole picture is the sound.

| Do this | and |
| --- | --- |
| Press on the water | ink goes in. Stay longer for more of it. Up to eight |
| Drag at once | stirs. Fast is rough, slow is smooth |
| Let an ink spread | its tone widens from one voice to many. Higher up it is brighter |
| Stir two together | where they mix, each changes the other's sound |
| Press an ink's ×, or **Wash** | washes out that one, or all |
| Turn Ink off, or hold Shift | a press sounds only while you hold it |
| Leave Drip on | clear drops fall in time, each with a soft note out of the ink there, and push the ink aside |
| The four rows of letter and number keys | play notes over it, an octave a row; arrows move them |

## Run it

```bash
npm install
npm run dev
```

## In every program

`Space` sustains keys. `Esc` closes a menu, Tune or Record. Otherwise it stops everything and takes away what you kept (lines in Beads stay). That, Clear, Wash, Tidy and Reset everything can be undone for a few seconds. What you set up in each program is still there after a reload, in the same tab.

**Sound**, at the bottom, is a timeline of the last 16 seconds. You and whatever plays by itself (wind and trails, waves and what you kept, breeze and pins, streams, or drips and inks) have tracks of their own, with names where notes or chords begin, and M and S to mute or solo all but you. Beside them is the sound at this moment: its wave and spectrum, and the parts it is made of.

MIDI keyboards connect from **Tune** (velocity, pitch wheel ±2 and sustain pedal everywhere; aftertouch, mod wheel and CC 74 shape held notes in Grass, Silk and Ink; in Ice aftertouch rubs the sheet, and the other two set how bright that is).

**Record**, beside Sound, keeps one recording, up to 20 minutes, of the program you are in. Play it back, drag its ends to trim it, then export it as:

- **Audio**: one 24-bit, 48 kHz WAV with a natural ending, named after its key and tempo.
- **Video**: the performance played again and filmed without the buttons, at 4K and 60 frames a second (1080 on phones and tablets, and for videos over two minutes), in the shape of the window it was played in.
- **Arrangement**: what you have set up, recorded or not, in a small `.contact` file. Drop it anywhere on Contact, or press Open arrangement, and it opens in its own program. Undo brings back what was there.

## How it is put together

| | |
| --- | --- |
| `src/main.ts` | The shell: program menu, header, panels, opening arrangements, computer keyboard. `start.ts` is the page's entry. |
| `src/recording.ts`, `take.ts` | The Record panel, and the recorder: the sound, and everything done while it is on. |
| `src/video.ts`, `film.ts` | Making a video: the page opens itself out of sight, goes through the recording again a frame at a time, and each frame is encoded with [Mediabunny](https://mediabunny.dev). |
| `src/arrangement.ts` | Reads and checks `.contact` files. Each program says what it keeps in its `keep` and `open`. |
| `src/program.ts` | What a program is. To add one, write it, give it a sound that fits `src/synth/instrument.ts`, and list it in `programs.ts` and `synth/worklet.ts`. |
| `src/synth/` | What the sounds share: the worklet, limiter, reverb and recording. Also Grass's sound: `voice.ts` is one blade, a morphing wavetable pad and a pair of blown, plucked strings, and `engine.ts` mixes voices into the ensemble, grain cloud, echo and reverb. |
| `dsp/` | The reverb, written in [Faust](https://faust.grame.fr) and compiled to `src/synth/reverb.wasm` with `npm run dsp`. Only needed after editing it. |
| `src/grass/` | `field.ts` is which pitch lives where, `player.ts` turns hands and keys into notes, `wind.ts` and `trails.ts` play by themselves, and `sway.ts`, `scene.ts` and `shaders.ts` move and draw it. |
| `src/ice/` | `engine.ts` is the sound: each sheet is five pairs of sines that taps and rubbing give energy. `pond.ts` is how sheets float, `parts.ts` what is kept, `program.ts` the gestures and waves, `scene.ts` and `shaders.ts` the picture. |
| `src/silk/` | `engine.ts` is the sound: each note is two sung voices that melt between two vowels. `cloth.ts` is how the cloth hangs and is pulled, `chords.ts` which chord lives where, `pins.ts` what stays and the breeze, `program.ts` the gestures, `scene.ts` and `shaders.ts` the picture. |
| `src/beads/` | `engine.ts` is the sound: each landing is a few partials dying away. `fall.ts` works out a bead's whole flight ahead of time and lands it on the beat, `streams.ts` is what keeps falling, `program.ts` the gestures, `scene.ts` and `shaders.ts` the picture. |
| `src/ink/` | `engine.ts` is the sound: each tone is two sines bent by others. `water.ts` is how the water moves, and the specks of ink in it that both the sound and the picture follow. `program.ts` is the gestures, `scene.ts` and `shaders.ts` carry the colour along on the graphics card. |
| `src/stage.ts` | The fixed size that every program plays on. The window and the Sound panel only change how it is shown, never what is heard. |
| `src/tuning.ts`, `tempo.ts`, `panel.ts`, `scope.ts` | Scales, the one beat, the Tune panel and the Sound panel. |

```bash
npm test         # tuning, aliasing, limiter, clicks, stuck notes, trails, wind, ice, silk, beads, ink
npm run render   # writes phrases to renders/*.wav without a browser
npm run build    # static site in dist/
```

What it is built on, with the licences, is in `public/credits.txt`.
