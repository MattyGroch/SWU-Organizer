import { beforeEach, describe, expect, it } from 'vitest';

import { cardKey, heldByHome } from '~/domain/deckBuild';
import { withPrecons } from '~/domain/decks';
import type { PreconCatalogEntry } from '~/domain/precons';

import { installChangeLog } from './changeLog';
import { SwuDatabase } from './db';
import { readDeckLibrary, writeDeckLibrary } from './deckLibrary';
import { tickPrecons, untickPrecons } from './preconLedger';

let database: SwuDatabase;
const ref = (baseNumber: number, count: number) => ({ setKey: 'SOR', baseNumber, count });

/** Leader #1, base #19, 3x #33 (first printing 133), 2x #50. */
const PRECON: PreconCatalogEntry = {
  key: 'sor-test',
  label: 'Test Precon',
  setKey: 'SOR',
  aspect: 'Heroism',
  file: 'sor-test.json',
  contents: {
    leader: ref(1, 1),
    base: ref(19, 1),
    mainDeck: [ref(33, 3), ref(50, 2)],
    sideboard: [],
  },
};
const first = (_setKey: string, base: number) => (base === 33 ? '133' : String(base));
const counts = async () =>
  Object.fromEntries((await database.owned.toArray()).map((r) => [r.id, r.count]));

beforeEach(async () => {
  database = new SwuDatabase(`test-${crypto.randomUUID()}`);
  await database.open();
});

describe('ticking a precon', () => {
  it('adds its list to the inventory under each first printing, and builds the deck', async () => {
    await database.owned.put({
      id: 'SOR:19',
      setKey: 'SOR',
      base: 19,
      num: '19',
      variant: 'normal',
      count: 2,
      updatedAt: 1,
    });
    const result = await tickPrecons([PRECON], first, database);
    expect(result).toEqual({ done: ['Test Precon'], refused: [] });
    expect(await counts()).toEqual({ 'SOR:1': 1, 'SOR:19': 3, 'SOR:133': 3, 'SOR:50': 2 });

    const library = await readDeckLibrary(database);
    expect(library.preconOwnership[PRECON.key]).toBe(1);
    const seen = withPrecons(library, [PRECON]);
    // The loose #19 stays loose: 3 owned, 1 held by the precon.
    expect(heldByHome(seen).get(cardKey('SOR', 19))?.binder.normal).toBe(1);
  });

  it('leaves a precon that is already owned alone, so a second tick never doubles it', async () => {
    await tickPrecons([PRECON], first, database);
    const again = await tickPrecons([PRECON], first, database);
    expect(again.done).toEqual([]);
    expect(await counts()).toEqual({ 'SOR:1': 1, 'SOR:19': 1, 'SOR:133': 3, 'SOR:50': 2 });
  });

  it('is logged as one action', async () => {
    const stop = installChangeLog(database);
    await tickPrecons([PRECON], first, database);
    await new Promise((r) => setTimeout(r, 30));
    stop();
    const log = await database.changeLog.toArray();
    expect(log.length).toBeGreaterThan(0);
    expect(new Set(log.map((e) => e.source))).toEqual(new Set(['Precon added']));
    expect(new Set(log.map((e) => e.groupId)).size).toBe(1);
  });
});

describe('un-ticking a precon', () => {
  it('takes exactly its own copies back out and drops the deck', async () => {
    await database.owned.put({
      id: 'SOR:19',
      setKey: 'SOR',
      base: 19,
      num: '19',
      variant: 'normal',
      count: 2,
      updatedAt: 1,
    });
    await tickPrecons([PRECON], first, database);
    const result = await untickPrecons([PRECON], database);
    expect(result).toEqual({ done: ['Test Precon'], refused: [] });
    expect(await counts()).toEqual({ 'SOR:19': 2 });
    const library = await readDeckLibrary(database);
    expect(library.preconOwnership[PRECON.key]).toBe(0);
    expect(library.customDecks).toEqual([]);
  });

  it('refuses while a card is out in another deck, and changes nothing', async () => {
    await tickPrecons([PRECON], first, database);
    const library = await readDeckLibrary(database);
    // Take both #50s out of the precon and into deck B.
    await writeDeckLibrary(
      {
        ...library,
        customDecks: [
          ...library.customDecks.map((d) => ({
            ...d,
            pulledCards: d.pulledCards.filter((r) => r.baseNumber !== 50),
          })),
          {
            id: 'b',
            name: 'B',
            createdAt: '',
            updatedAt: '',
            physical: false,
            copies: 1,
            sourceText: '',
            constructed: true,
            pulledCards: [{ ...ref(50, 2), variants: { normal: 2 } }],
            leader: ref(2, 1),
            base: ref(20, 1),
            mainDeck: [],
            sideboard: [],
          },
        ],
      },
      database,
    );
    const before = await counts();
    const result = await untickPrecons([PRECON], database);
    expect(result.done).toEqual([]);
    expect(result.refused[0]!.reason).toMatch(/incomplete: 2 cards are out/);
    expect(await counts()).toEqual(before);
    expect((await readDeckLibrary(database)).preconOwnership[PRECON.key]).toBe(1);
  });

  it('refuses rather than go below what other decks hold', async () => {
    await tickPrecons([PRECON], first, database);
    // The inventory no longer has the precon's #19 (say it was edited by hand).
    await database.owned.delete('SOR:19');
    const result = await untickPrecons([PRECON], database);
    expect(result.done).toEqual([]);
    expect(result.refused[0]!.reason).toMatch(/aren't in your inventory/);
    expect((await readDeckLibrary(database)).preconOwnership[PRECON.key]).toBe(1);
  });
});
