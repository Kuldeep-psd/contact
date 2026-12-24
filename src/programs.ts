import { beads } from './beads/program';
import { gears } from './gears/program';
import { grass } from './grass/program';
import { ice } from './ice/program';
import { ink } from './ink/program';
import { LAB } from './lab';
import type { Program, Shell } from './program';
import { silk } from './silk/program';
import { tape } from './tape/program';
import type { ProgramId } from './synth/worklet';
import { wire } from './wire/program';

/** Every program there is, but Tape only where LAB is on; `fresh` if it has only just come out. Each is made the first time it is chosen. */
export const PROGRAMS = {
  grass: { name: 'Grass', about: 'Brush it. Soft and airy', sky: '#a3b0aa', make: grass },
  ice: { name: 'Ice', about: 'Rub it. Glass and low bows', sky: '#17323b', make: ice },
  silk: { name: 'Silk', about: 'Pull it. Long, sung chords', sky: '#3a1230', make: silk },
  beads: { name: 'Beads', about: 'Draw for it. Falling beats and bells', sky: '#4f5f7c', make: beads },
  ink: { name: 'Ink', about: 'Drop it and stir. Tones that blend', sky: '#dfe6ea', make: ink },
  gears: { name: 'Gears', about: 'Snap its teeth. Beats that turn', sky: '#101012', fresh: true, make: gears },
  ...(LAB && { tape: { name: 'Tape', about: 'Cut it. Loops that drift', sky: '#e4e1da', fresh: true, make: tape } }),
  wire: { name: 'Wire', about: 'Draw it. Strum it. It keeps strumming', sky: '#0e1013', fresh: true, make: wire },
} as Record<ProgramId, { name: string; about: string; sky: string; fresh?: true; make: (shell: Shell) => Program }>;
