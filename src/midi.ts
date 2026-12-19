import type { Player } from './player';
import type { Field } from './grass/field';

export interface MidiHost {
  player: Player;
  field(): Field;
  now(): number;
  bend(semitones: number): void;
}

/** Plays the field from any MIDI controller. Resolves to the names of the connected inputs. */
export async function connectMidi(host: MidiHost, onChange: (inputs: string[]) => void) {
  const { WebMidi } = await import('webmidi');
  await WebMidi.enable();
  const { player } = host;
  const down = new Set<string>();
  const listen = () => {
    for (const input of WebMidi.inputs) {
      input.removeListener();
      const name = (note: { number: number }, channel: number) => `midi-${input.id}-${channel}-${note.number}`;
      input.addListener('noteon', (e) => {
        const field = host.field();
        const pitch = field.tune(e.note.number);
        const key = name(e.note, e.message.channel);
        const vel = e.note.attack;
        down.add(key);
        player.down(key, pitch, 0.08 + 0.92 * vel, field.nearest(pitch), host.now());
      });
      input.addListener('noteoff', (e) => {
        const key = name(e.note, e.message.channel);
        down.delete(key);
        player.up(key);
      });
      input.addListener('keyaftertouch', (e) => player.shape(name(e.note, e.message.channel), { press: Number(e.value) }));
      input.addListener('channelaftertouch', (e) => down.forEach((k) => player.shape(k, { press: Number(e.value) })));
      input.addListener('pitchbend', (e) => host.bend(Number(e.value) * 2));
      input.addListener('controlchange', (e) => {
        const v = Number(e.value);
        if (e.controller.number === 64) player.setPedal(v >= 0.5);
        if (e.controller.number === 1 || e.controller.number === 74) down.forEach((k) => player.shape(k, { timbre: v }));
        if (e.controller.number === 121) host.bend(0);
        if (e.controller.number === 120) player.silence();
        if (e.controller.number === 123) player.release((k) => k.startsWith('midi-'));
      });
    }
    onChange(WebMidi.inputs.map((i) => i.name));
  };
  WebMidi.addListener('connected', listen);
  WebMidi.addListener('disconnected', (e) => {
    if (e.port.type !== 'input') return;
    // A pulled cable never sends note-off, pedal-up or a centred wheel.
    player.setPedal(false);
    host.bend(0);
    for (const k of down)
      if (k.startsWith(`midi-${e.port.id}-`)) {
        down.delete(k);
        player.up(k);
      }
    listen();
  });
  listen();
}
