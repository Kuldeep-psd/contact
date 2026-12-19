/** What the page's address asks for. */
const asked = new URLSearchParams(globalThis.location?.hash.slice(1));
/** How finely to draw, when the page is only making a film of a recording, and otherwise 0. */
export const film = Number(asked.get('film'));
/** The stage an arrangement was made on, if the page is to open with that and not its own. */
export const stage = asked.get('stage');
