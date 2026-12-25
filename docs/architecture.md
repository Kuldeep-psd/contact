# How it is put together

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
| `src/gears/` | `engine.ts` is the sound, with `kits.ts` and `extras.ts` the drums and the pack. `train.ts` is what turns when, `cluster.ts` where gears fit together, `program.ts` the gestures, `scene.ts` and `shaders.ts` the picture. |
| `src/wire/` | `engine.ts` is the sound: strings, and what they are strung on. `wires.ts` is the wires and their magnets, `strums.ts` the strums that keep going, `program.ts` the gestures, `scene.ts` and `shaders.ts` the picture. |
| `src/tape/` | Tape, a program still being made. It and Silk's camera hands are only in `npm run lab`. |
| `src/stage.ts` | The fixed size that every program plays on. The window and the Sound panel only change how it is shown, never what is heard. |
| `src/tuning.ts`, `tempo.ts`, `panel.ts`, `scope.ts` | Scales, the one beat, the Tune panel and the Sound panel. |
