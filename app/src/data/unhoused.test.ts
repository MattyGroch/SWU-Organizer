import { beforeEach, describe, expect, it } from 'vitest';

import type { DeckLibrary, SavedDeck } from '~/domain/decks';
import type { HomeLookup } from '~/domain/deckBuild';
import { homesOf, indexOwnership, ownedFor } from '~/domain/ownership';

import { SwuDatabase, type OwnedPrinting } from './db';
import { readDeckLibrary, writeDeckLibrary } from './deckLibrary';
import { restoreCard } from './pocket';
import {
  addUnhousedCopy,
  dropUnhoused,
  houseCopies,
  planPutAway,
  putAway,
  removeFromBox,
  retagCopy,
  unhouseFromPocket,
} from './unhoused';

let database: SwuDatabase;

const own = (
  num: string,
  variant: OwnedPrinting['variant'],
  count: number,
  extra: Partial<OwnedPrinting> = {},
): OwnedPrinting => ({
  id: `SOR:${num}`,
  setKey: 'SOR',
  base: 5,
  num,
  variant,
  count,
  updatedAt: 1,
  ...extra,
});
const ref = (baseNumber: number, count = 1) => ({ setKey: 'SOR', baseNumber, count });
const deck = (pulled: SavedDeck['pulledCards']): SavedDeck =>
  ({
    id: 'd1',
    name: 'Deck',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    physical: false,
    copies: 1,
    sourceText: '',
    constructed: true,
    pulledCards: pulled,
    leader: ref(1),
    base: ref(2),
    mainDeck: [ref(5, 3)],
    sideboard: [],
  }) as unknown as SavedDeck;
const library = (...decks: SavedDeck[]): DeckLibrary => ({
  customDecks: decks,
  preconOwnership: {},
});

const homes =
  (rows: OwnedPrinting[]): HomeLookup =>
  (_setKey, base) =>
    homesOf(ownedFor(indexOwnership(rows), base));
const row = async (id: string) => (await database.owned.get(id))!;

beforeEach(async () => {
  database = new SwuDatabase(`test-${crypto.randomUUID()}`);
  await database.open();
});

describe('removeFromBox (the deck minus button)', () => {
  it('leaves the copy owned but unhoused, not back in the binder', async () => {
    const rows = [own('005', 'normal', 3)];
    await database.owned.bulkPut(rows);
    await writeDeckLibrary(
      library(deck([{ setKey: 'SOR', baseNumber: 5, count: 2, variants: { normal: 2 } }])),
      database,
    );

    expect(await removeFromBox('d1', 'SOR', 5, 3, homes(rows), [], database)).toBe(true);

    expect(await row('SOR:005')).toMatchObject({ count: 3, unhoused: 1 });
    expect((await readDeckLibrary(database)).customDecks[0]!.pulledCards).toEqual([
      expect.objectContaining({ count: 1, variants: { normal: 1 } }),
    ]);
  });

  it('takes a bulk-box copy out of the bulk count when it becomes unhoused', async () => {
    const rows = [own('005', 'normal', 3, { bulk: 1 })];
    await database.owned.bulkPut(rows);
    await writeDeckLibrary(
      library(
        deck([
          {
            setKey: 'SOR',
            baseNumber: 5,
            count: 1,
            variants: { normal: 1 },
            fromBulk: { normal: 1 },
          },
        ]),
      ),
      database,
    );

    expect(await removeFromBox('d1', 'SOR', 5, 3, homes(rows), [], database)).toBe(true);

    const after = await row('SOR:005');
    expect(after).toMatchObject({ count: 3, unhoused: 1 });
    expect(after.bulk).toBeUndefined();
  });

  it('removes a copy nobody owns from the deck without inventing one', async () => {
    await writeDeckLibrary(
      library(deck([{ setKey: 'SOR', baseNumber: 5, count: 1, variants: { normal: 1 } }])),
      database,
    );
    expect(await removeFromBox('d1', 'SOR', 5, 3, homes([]), [], database)).toBe(false);
    expect(await database.owned.count()).toBe(0);
    expect((await readDeckLibrary(database)).customDecks[0]!.pulledCards).toEqual([]);
  });

  it('does nothing for a deck that is not built', async () => {
    const rows = [own('005', 'normal', 3)];
    await database.owned.bulkPut(rows);
    await writeDeckLibrary(library({ ...deck([]), constructed: false }), database);
    expect(await removeFromBox('d1', 'SOR', 5, 3, homes(rows), [], database)).toBe(false);
    expect(await row('SOR:005')).toMatchObject({ count: 3 });
  });
});

describe('putAway', () => {
  it('puts a copy in the binder when its pocket has room: it just stops being unhoused', async () => {
    await database.owned.put(own('005', 'normal', 2, { unhoused: 1 }));
    const result = await putAway(
      { setKey: 'SOR', base: 5, num: '005', variant: 'normal' },
      3,
      undefined,
      database,
    );
    expect(result).toMatchObject({ binder: 1, bulk: 0 });
    const after = await row('SOR:005');
    expect(after.unhoused).toBeUndefined();
    expect(after.bulk).toBeUndefined();
    expect(after.count).toBe(2);
  });

  it('sends a copy to the bulk box when the pocket is full of copies as good', async () => {
    await database.owned.put(own('005', 'normal', 4, { unhoused: 1 }));
    await putAway(
      { setKey: 'SOR', base: 5, num: '005', variant: 'normal' },
      3,
      undefined,
      database,
    );
    expect(await row('SOR:005')).toMatchObject({ count: 4, bulk: 1 });
    expect((await row('SOR:005')).unhoused).toBeUndefined();
  });

  it('bumps the weakest copy to bulk when a better one comes in', async () => {
    await database.owned.bulkPut([
      own('005', 'normal', 3),
      own('324', 'hyperspace', 1, { unhoused: 1 }),
    ]);
    const result = await putAway(
      { setKey: 'SOR', base: 5, num: '324', variant: 'hyperspace' },
      3,
      undefined,
      database,
    );
    expect(result).toMatchObject({ binder: 1, bumped: ['normal'] });
    expect(await row('SOR:005')).toMatchObject({ count: 3, bulk: 1 });
    expect((await row('SOR:324')).unhoused).toBeUndefined();
  });

  it('judges several copies one by one, and counts copies out in a deck as out of the pocket', async () => {
    // Three owned plus two unhoused; one Normal is in a deck, so the pocket holds two.
    await database.owned.put(own('005', 'normal', 5, { unhoused: 2 }));
    await writeDeckLibrary(
      library(deck([{ setKey: 'SOR', baseNumber: 5, count: 1, variants: { normal: 1 } }])),
      database,
    );
    const item = { setKey: 'SOR', base: 5, num: '005', variant: 'normal' } as const;
    expect(await planPutAway(item, 3, undefined, database)).toEqual({
      binder: 1,
      bulk: 1,
      bumped: [],
    });
    await putAway(item, 3, undefined, database);
    expect(await row('SOR:005')).toMatchObject({ count: 5, bulk: 1 });
  });

  it('sends everything to the bulk box when asked', async () => {
    await database.owned.put(own('005', 'normal', 1, { unhoused: 1 }));
    await putAway({ setKey: 'SOR', base: 5, num: '005', variant: 'normal' }, 3, 'bulk', database);
    expect(await row('SOR:005')).toMatchObject({ count: 1, bulk: 1 });
  });

  it('does nothing when no copy is unhoused', async () => {
    await database.owned.put(own('005', 'normal', 2));
    expect(
      await putAway(
        { setKey: 'SOR', base: 5, num: '005', variant: 'normal' },
        3,
        undefined,
        database,
      ),
    ).toBeNull();
    expect(await row('SOR:005')).toEqual(own('005', 'normal', 2));
  });

  it('can be undone exactly', async () => {
    await database.owned.bulkPut([
      own('005', 'normal', 3),
      own('324', 'hyperspace', 1, { unhoused: 1 }),
    ]);
    const before = await database.owned.toArray();
    const result = await putAway(
      { setKey: 'SOR', base: 5, num: '324', variant: 'hyperspace' },
      3,
      undefined,
      database,
    );
    await restoreCard(result!.before, database);
    expect(await database.owned.toArray()).toEqual(before);
  });

  it('leaves rows it did not change exactly as they were', async () => {
    await database.owned.bulkPut([
      own('005', 'normal', 2),
      own('324', 'hyperspace', 1, { unhoused: 1 }),
    ]);
    await putAway(
      { setKey: 'SOR', base: 5, num: '324', variant: 'hyperspace' },
      3,
      undefined,
      database,
    );
    expect(await row('SOR:005')).toEqual(own('005', 'normal', 2));
  });
});

describe('dropUnhoused', () => {
  const item = { setKey: 'SOR' as const, base: 5, num: '005' };

  it('takes one unhoused copy out of the collection, leaving the filed ones alone', async () => {
    await database.owned.put(own('005', 'normal', 4, { bulk: 1, unhoused: 2 }));
    const result = await dropUnhoused(item, 1, database);
    expect(result?.removed).toBe(1);
    expect(await row('SOR:005')).toMatchObject({ count: 3, bulk: 1, unhoused: 1 });
  });

  it('takes them all, and the row goes when nothing is left', async () => {
    await database.owned.put(own('005', 'normal', 2, { unhoused: 2 }));
    expect((await dropUnhoused(item, undefined, database))?.removed).toBe(2);
    expect(await database.owned.get('SOR:005')).toBeUndefined();
  });

  it('never removes a copy that is filed in the binder or bulk box', async () => {
    await database.owned.put(own('005', 'normal', 3, { bulk: 1, unhoused: 1 }));
    expect((await dropUnhoused(item, 5, database))?.removed).toBe(1);
    expect(await row('SOR:005')).toMatchObject({ count: 2, bulk: 1 });
    expect((await row('SOR:005')).unhoused).toBeUndefined();
    // Nothing unhoused any more: nothing more to drop.
    expect(await dropUnhoused(item, 1, database)).toBeNull();
    expect(await row('SOR:005')).toMatchObject({ count: 2 });
  });

  it('can be undone exactly', async () => {
    const start = own('005', 'normal', 2, { unhoused: 2 });
    await database.owned.put(start);
    const result = await dropUnhoused(item, undefined, database);
    await restoreCard(result!.before, database);
    expect(await row('SOR:005')).toEqual(start);
  });
});

describe('houseCopies and addUnhousedCopy', () => {
  const item = { setKey: 'SOR' as const, base: 5, num: '005', variant: 'normal' as const };

  it('records a copy that has arrived but has no home yet', async () => {
    await addUnhousedCopy(item, database);
    await addUnhousedCopy(item, database);
    expect(await row('SOR:005')).toMatchObject({ count: 2, unhoused: 2 });
  });

  it('puts away only as many copies as the stack holds', async () => {
    await database.owned.put(own('005', 'normal', 3, { unhoused: 3 }));
    const housed = await houseCopies([item, item], () => 5, database);
    expect(housed).toEqual({ binder: 2, bulk: 0 });
    expect(await row('SOR:005')).toMatchObject({ count: 3, unhoused: 1 });
  });

  it('counts copies sent to the bulk box and ones bumped there', async () => {
    await database.owned.put(own('005', 'normal', 3, { unhoused: 1 }));
    expect(await houseCopies([item], () => 2, database)).toEqual({ binder: 0, bulk: 1 });
    expect(await row('SOR:005')).toMatchObject({ count: 3, bulk: 1 });
  });

  it('skips a printing with nothing unhoused', async () => {
    await database.owned.put(own('005', 'normal', 2));
    expect(await houseCopies([item], () => 3, database)).toEqual({ binder: 0, bulk: 0 });
  });
});

describe('unhouseFromPocket (removing a card in the Binder)', () => {
  it('keeps the copy owned but out of the pocket, rather than dropping it', async () => {
    await database.owned.put(own('005', 'normal', 3, { bulk: 1 }));
    const result = await unhouseFromPocket('SOR', 5, 'normal', database);
    expect(result.moved).toBe(1);
    expect(await row('SOR:005')).toMatchObject({ count: 3, bulk: 1, unhoused: 1 });
  });

  it('only takes from the pocket: bulk copies stay, and an empty pocket moves nothing', async () => {
    await database.owned.put(own('005', 'normal', 2, { bulk: 2 }));
    const result = await unhouseFromPocket('SOR', 5, 'normal', database);
    expect(result.moved).toBe(0);
    expect(await row('SOR:005')).toEqual(own('005', 'normal', 2, { bulk: 2 }));
  });

  it('empties the whole pocket across printings when no printing is named, and undoes exactly', async () => {
    await database.owned.put(own('005', 'normal', 3, { bulk: 1 }));
    await database.owned.put({ ...own('900', 'foil', 1), id: 'SOR:900' });
    const { moved, before } = await unhouseFromPocket('SOR', 5, undefined, database);
    expect(moved).toBe(3);
    expect(await row('SOR:005')).toMatchObject({ count: 3, bulk: 1, unhoused: 2 });
    expect(await row('SOR:900')).toMatchObject({ count: 1, unhoused: 1 });
    await restoreCard(before, database);
    expect(await row('SOR:005')).toEqual(own('005', 'normal', 3, { bulk: 1 }));
    expect((await row('SOR:900')).unhoused).toBeUndefined();
  });
});

describe('retagCopy (saying which promo a copy is)', () => {
  const from = { setKey: 'SOR' as const, base: 5, num: 'P25-5', variant: 'promo' as const };
  const to = { num: 'G25-2', variant: 'promo' as const };
  const promo = (num: string, count: number, extra: Partial<OwnedPrinting> = {}) =>
    ({ ...own(num, 'promo', count, extra), id: `SOR:${num}` }) as OwnedPrinting;

  it('moves one copy to the other promo, leaving the rest', async () => {
    await database.owned.put(promo('P25-5', 3));
    const result = await retagCopy(from, to, database);
    expect(result.moved).toBe(1);
    expect(await row('SOR:P25-5')).toMatchObject({ count: 2 });
    expect(await row('SOR:G25-2')).toMatchObject({ count: 1, variant: 'promo', base: 5 });
  });

  it('removes the old row once its last copy moves', async () => {
    await database.owned.put(promo('P25-5', 1));
    await retagCopy(from, to, database);
    expect(await database.owned.get('SOR:P25-5')).toBeUndefined();
    expect(await row('SOR:G25-2')).toMatchObject({ count: 1 });
  });

  it('keeps the copy’s home: an unhoused copy stays unhoused, a bulk one stays in the box', async () => {
    await database.owned.put(promo('P25-5', 2, { unhoused: 1, bulk: 1 }));
    await retagCopy(from, to, database);
    expect(await row('SOR:G25-2')).toMatchObject({ count: 1, unhoused: 1 });
    expect((await row('SOR:G25-2')).bulk).toBeUndefined();
    await retagCopy(from, to, database);
    expect(await row('SOR:G25-2')).toMatchObject({ count: 2, unhoused: 1, bulk: 1 });
    expect(await database.owned.get('SOR:P25-5')).toBeUndefined();
  });

  it('does nothing across variants or for a copy that is not there', async () => {
    await database.owned.put(promo('P25-5', 1));
    expect((await retagCopy(from, { num: 'G25-2F', variant: 'promo-foil' }, database)).moved).toBe(
      0,
    );
    expect((await retagCopy({ ...from, num: 'P25-9' }, to, database)).moved).toBe(0);
    expect(await row('SOR:P25-5')).toMatchObject({ count: 1 });
  });

  it('can be undone exactly', async () => {
    const start = promo('P25-5', 2, { unhoused: 1 });
    await database.owned.put(start);
    const { before } = await retagCopy(from, to, database);
    await restoreCard(before, database);
    expect(await row('SOR:P25-5')).toEqual(start);
    expect(await database.owned.get('SOR:G25-2')).toBeUndefined();
  });
});
