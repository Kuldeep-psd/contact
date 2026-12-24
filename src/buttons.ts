/** The buttons that belong to playing: those of a program, what is kept on its stage, its menus there, and the tracks. What a gear can be set to is not here, as sliding over it does that too: Gears notes it. */
const PLAYED = 'nav [data-for], .kept button, #gear-chooser > button, #tape-labels button, #tape-sounds button, #scope button';
export const played = (target: EventTarget | null) => (target as HTMLElement | null)?.closest?.<HTMLElement>(PLAYED) ?? undefined;

/** Where a button is on the page: the nearest id, then the way down from it. The same page built again has it in the same place. */
export function path(button: Element): string {
  if (button.id) return `#${button.id}`;
  const parent = button.parentElement!;
  return `${path(parent)} > :nth-child(${[...parent.children].indexOf(button) + 1})`;
}
