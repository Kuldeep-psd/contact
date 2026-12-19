import { afterEach, expect, test, vi } from 'vitest';

afterEach(() => vi.unstubAllGlobals());

/** Where each landing of the first stream is, as a column of notes, and on which beat. */
async function tune(phone: boolean, columns: number) {
  vi.resetModules();
  vi.stubGlobal('screen', { width: 390, height: 844 });
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: phone && query.includes('coarse') }));
  const [{ Fall }, { MOUTH_AT, SIZE, START }, { STAGE }] = await Promise.all([import('../src/beads/fall'), import('../src/beads/start'), import('../src/stage')]);
  const fall = new Fall(STAGE.width, STAGE.height);
  fall.rods = START;
  const bead = fall.drop(2, 1, SIZE[1], MOUTH_AT.x, MOUTH_AT.y, 0);
  const out: string[] = [];
  for (;;) {
    const f = bead.flights.at(-1)!;
    if (!f.rod) return out.join(' ');
    const beat = f.from + f.given;
    out.push(`${Math.floor((fall.at(f, beat).x / STAGE.width) * columns)}@${beat}`);
    if (!fall.bounce(bead)) return out.join(' ');
  }
}

test('what Beads plays when it is first opened stays as it is', async () => {
  expect(await tune(false, 11)).toMatchInlineSnapshot(`"3@1 2@2.5 2@3.75 2@4.5 3@5 4@5.75 5@6.5 6@7.5 6@7.75 6@8 7@9 6@9.75 6@10.25 6@10.5 6@10.75 6@11 6@11.25 6@11.5 5@11.75 5@12"`);
  expect(await tune(true, 8)).toMatchInlineSnapshot(`"2@1 5@2.5 6@3.75 5@4.75 5@5.5 4@6.25 3@7 1@8"`);
});
