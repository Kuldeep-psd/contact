# Contact

**Seven instruments you play by touch, in your browser.** Brush grass, rub ice, pull silk, drop beads, stir ink, turn gears, strum wire.

### [Play it →](https://contact-synth.vercel.app)

![Grass, ice, silk, beads on brass bars, and ink in water, side by side](public/preview.jpg)

Contact is a synthesizer without a piano keyboard on the screen. Each instrument is a material with its own sound and its own way of being played, and what you see is what you hear: how a sheet of ice floats, how cloth hangs and how ink spreads all shape the sound. Almost everything is synthesized live.

<table>
<tr>
<td width="25%" valign="top"><img src="public/pieces/grass/default.wide.webp" alt="Grass" width="100%"><br><b>Grass</b><br>Brush it. Soft and airy</td>
<td width="25%" valign="top"><img src="public/pieces/ice/default.wide.webp" alt="Ice" width="100%"><br><b>Ice</b><br>Rub it. Glass and low bows</td>
<td width="25%" valign="top"><img src="public/pieces/silk/default.wide.webp" alt="Silk" width="100%"><br><b>Silk</b><br>Pull it. Long, sung chords</td>
<td width="25%" valign="top"><img src="public/pieces/beads/default.wide.webp" alt="Beads" width="100%"><br><b>Beads</b><br>Draw for it. Falling beats and bells</td>
</tr>
<tr>
<td width="25%" valign="top"><img src="public/pieces/ink/default.wide.webp" alt="Ink" width="100%"><br><b>Ink</b><br>Drop it and stir. Tones that blend</td>
<td width="25%" valign="top"><img src="public/pieces/gears/default.wide.webp" alt="Gears" width="100%"><br><b>Gears</b><br>Snap its teeth. Beats that turn</td>
<td width="25%" valign="top"><img src="public/pieces/wire/default.wide.webp" alt="Wire" width="100%"><br><b>Wire</b><br>Draw it. Strum it. It keeps strumming</td>
<td width="25%" align="center"><a href="https://contact-synth.vercel.app"><b>Play them →</b></a></td>
</tr>
</table>

- **Hard to play badly.** By default the notes under your hand are in the scale, and what you leave playing keeps time.
- **It keeps going.** Trails, waves, pins, streams and strums stay and play on while you add to them.
- **Take it with you.** Record up to 20 minutes, then export 24-bit audio, video up to 4K, or the whole arrangement as a small file.
- **Bring a keyboard.** Computer keys work everywhere, and so does MIDI.

[How to play each one](docs/playing.md)

## Run it

Needs Node 20.19 or newer.

```bash
npm install
npm run dev
```

| Command | What it does |
| --- | --- |
| `npm test` | Checks tuning, timing, clicks, stuck notes and every instrument |
| `npm run build` | Makes the static site in `dist/` |
| `npm run render` | Writes phrases to `renders/*.wav` without a browser |
| `npm run lab` | Runs it with what is still being made |

## How it works

The sound runs in an AudioWorklet, written in TypeScript, with a reverb written in [Faust](https://faust.grame.fr) and compiled to WebAssembly. The pictures are [three.js](https://threejs.org) and hand-written shaders. Videos are encoded in the browser with [Mediabunny](https://mediabunny.dev).

[How the code is put together](docs/architecture.md), including how to add an instrument.

## Licence

[MIT](LICENSE) for Contact's own code. The libraries, typeface and recordings it uses keep their own licences, all listed in [credits.txt](public/credits.txt).

Made by [Kuldeep Singh](https://kuldes.com).
