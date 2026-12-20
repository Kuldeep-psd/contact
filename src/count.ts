/** The site's number in Umami, which keeps the counts. It is no secret. */
const SITE = '0f3df450-e712-4484-b4c6-822cc7fa016d';

type Umami = { track(what: string): void };
let ready: Promise<Umami | undefined> | undefined;
const counted = new Set<string>();

/** Counts something the first time it happens on this visit. The names are read as they are in Umami. */
export function count(what: string) {
  if (!ready || counted.has(what)) return;
  counted.add(what);
  void ready.then((umami) => umami?.track(what));
}

/** Counts the visit, and how long it lasts. Only on the real site, and not in the page that videos are filmed from. */
export function startCounting() {
  const script = Object.assign(document.createElement('script'), { src: 'https://cloud.umami.is/script.js', async: true });
  Object.assign(script.dataset, { websiteId: SITE, domains: 'contact-synth.vercel.app', excludeHash: 'true' });
  ready = new Promise((done) => {
    script.onload = () => done((window as unknown as { umami?: Umami }).umami);
    // Many ad blockers stop it. Everything else goes on.
    script.onerror = () => done(undefined);
  });
  document.head.append(script);
  let minutes = 0;
  setInterval(() => {
    if (document.hidden) return;
    minutes++;
    if (minutes === 1) count('Stayed 1 minute');
    if (minutes === 5) count('Stayed 5 minutes');
  }, 60000);
}
