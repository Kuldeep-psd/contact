/** The buttons that belong to playing: those of a program, what is kept on its stage, and the tracks. */
const PLAYED = 'nav [data-for], .kept button, #scope button';
export const played = (target: EventTarget | null) => (target as HTMLElement | null)?.closest?.<HTMLElement>(PLAYED) ?? undefined;

/** Where a button is on the page: the nearest id, then the way down from it. The same page built again has it in the same place. */
export function path(button: Element): string {
  if (button.id) return `#${button.id}`;
  const parent = button.parentElement!;
  return `${path(parent)} > :nth-child(${[...parent.children].indexOf(button) + 1})`;
}
