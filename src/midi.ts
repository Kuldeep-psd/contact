import type { Program } from './program';

/** Plays whichever program is up from any MIDI controller. Resolves to the names of the connected inputs. */
export async function connectMidi(program: () => Program, onChange: (inputs: string[]) => void) {
  const { WebMidi } = await import('webmidi');
  await WebMidi.enable();
  const down = new Set<string>();
  const listen = () => {
    for (const input of WebMidi.inputs) {
      input.removeListener();
      const name = (note: { number: number }, channel: number) => `midi-${input.id}-${channel}-${note.number}`;
      input.addListener('noteon', (e) => {
        const key = name(e.note, e.message.channel);
        const vel = e.note.attack;
        down.add(key);
        program().keys.note(key, e.note.number, 0.08 + 0.92 * vel);
      });
      input.addListener('noteoff', (e) => {
        const key = name(e.note, e.message.channel);
        down.delete(key);
        program().keys.up(key);
      });
      input.addListener('keyaftertouch', (e) => program().keys.shape(name(e.note, e.message.channel), { press: Number(e.value) }));
      input.addListener('channelaftertouch', (e) => down.forEach((k) => program().keys.shape(k, { press: Number(e.value) })));
      input.addListener('pitchbend', (e) => program().keys.bend(Number(e.value) * 2));
      input.addListener('controlchange', (e) => {
        const v = Number(e.value);
        if (e.controller.number === 64) program().keys.setPedal(v >= 0.5);
        if (e.controller.number === 1 || e.controller.number === 74) down.forEach((k) => program().keys.shape(k, { timbre: v }));
        if (e.controller.number === 121) program().keys.bend(0);
        if (e.controller.number === 120) program().keys.silence();
        if (e.controller.number === 123) program().keys.release((k) => k.startsWith('midi-'));
      });
    }
    onChange(WebMidi.inputs.map((i) => i.name));
  };
  WebMidi.addListener('connected', listen);
  WebMidi.addListener('disconnected', (e) => {
    if (e.port.type !== 'input') return;
    // A pulled cable never sends note-off, pedal-up or a centred wheel.
    program().keys.setPedal(false);
    program().keys.bend(0);
    for (const k of down)
      if (k.startsWith(`midi-${e.port.id}-`)) {
        down.delete(k);
        program().keys.up(k);
      }
    listen();
  });
  listen();
}
