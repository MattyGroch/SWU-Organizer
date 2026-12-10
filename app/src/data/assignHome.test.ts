import { beforeEach, describe, expect, it } from 'vitest';

import { parseSetCatalog, toLoadedSet } from '~/domain/catalog';
import type { SavedDeck } from '~/domain/decks';
import { findOrphans, type Orphan } from '~/domain/ledger';

import { adviseOrphan, assignOrphanHome, undoAssign } from './assignHome';
import { SwuDatabase } from './db';
import { readDeckLibrary, writeDeckLibraryQuietly } from './deckLibrary';
import { printingFor } from './inventory';

const set = toLoadedSet(
  parseSetCatalog({
    setKey: 'SOR',
    label: 'SOR',
    cards: [
      {
        base: 59,
        name: '2-1B Surgical Droid',
        type: 'Unit',
        aspects: [],
        printings: [
          { num: '059', variant: 'normal' },
          { num: '059F', variant: 'foil' },
          { num: '324', variant: 'hyperspace' },
        ],
      },
    ],
  }),
  new Map(),
);
const normal = printingFor(set, 59, 'normal')!;
const foil = printingFor(set, 59, 'foil')!;
const hyperspace = printingFor(set, 59, 'hyperspace')!;

const deck = (pulledCards: SavedDeck['pulledCards']): SavedDeck => ({
  id: 'd1',
  name: 'Droid Deck',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  physical: false,
  copies: 1,
  sourceText: '',
  leader: { setKey: 'SOR', baseNumber: 1, count: 1 },
  base: { setKey: 'SOR', baseNumber: 19, count: 1 },
  mainDeck: [{ setKey: 'SOR', baseNumber: 59, count: 1 }],
  sideboard: [],
  constructed: true,
  pulledCards,
});

describe('assigning a home to orphaned copies', () => {
  let database: SwuDatabase;

  beforeEach(async () => {
    database = new SwuDatabase(`test-${crypto.randomUUID()}`);
    await database.open();
  });

  const own = (printing: typeof normal, count: number, bulk = 0) =>
    database.owned.put({
      id: `SOR:${printing.num}`,
      setKey: 'SOR',
      base: 59,
      num: printing.num,
      variant: printing.variant,
      count,
      ...(bulk ? { bulk } : {}),
      updatedAt: 0,
    });
  const useLibrary = (pulledCards: SavedDeck['pulledCards']) =>
    writeDeckLibraryQuietly({ customDecks: [deck(pulledCards)], preconOwnership: {} }, database);
  const rows = async () =>
    Object.fromEntries(
      (await database.owned.toArray()).map((r) => [r.variant, [r.count, r.bulk ?? 0]]),
    );
  const orphansNow = async (): Promise<Orphan[]> =>
    findOrphans(await database.owned.toArray(), await readDeckLibrary(database));
  const firstOrphan = async () => (await orphansNow())[0]!;

  it('puts a copy in the binder when the pocket has room', async () => {
    await useLibrary([{ setKey: 'SOR', baseNumber: 59, count: 1, variants: { foil: 1 } }]);
    const orphan = await firstOrphan();
    expect(await adviseOrphan(orphan, 3, database)).toEqual({ kind: 'binder' });

    const result = await assignOrphanHome(orphan, foil, 3, 'recommended', database);
    expect(result).toMatchObject({ assigned: 1, toBinder: 1, toBulk: 0, bumped: 0 });
    expect(await rows()).toEqual({ foil: [1, 0] });
    expect(await orphansNow()).toEqual([]);
  });

  it('sends it to the bulk box, and marks the deck, when the pocket is full of better copies', async () => {
    await own(foil, 3);
    await useLibrary([{ setKey: 'SOR', baseNumber: 59, count: 1, variants: { normal: 1 } }]);
    const orphan = await firstOrphan();
    expect(await adviseOrphan(orphan, 3, database)).toEqual({ kind: 'bulk' });

    const result = await assignOrphanHome(orphan, normal, 3, 'recommended', database);
    expect(result).toMatchObject({ assigned: 1, toBulk: 1, toBinder: 0 });
    expect(await rows()).toEqual({ foil: [3, 0], normal: [1, 1] });
    expect((await readDeckLibrary(database)).customDecks[0]!.pulledCards[0]).toMatchObject({
      fromBulk: { normal: 1 },
    });
    expect(await orphansNow()).toEqual([]);
  });

  it('bumps the weakest pocket copy to bulk when the orphan is better', async () => {
    await own(normal, 3);
    await useLibrary([{ setKey: 'SOR', baseNumber: 59, count: 1, variants: { hyperspace: 1 } }]);
    const orphan = await firstOrphan();
    expect(await adviseOrphan(orphan, 3, database)).toEqual({
      kind: 'binder-bump',
      replaces: 'normal',
    });

    const result = await assignOrphanHome(orphan, hyperspace, 3, 'recommended', database);
    expect(result).toMatchObject({ assigned: 1, toBinder: 1, bumped: 1 });
    expect(await rows()).toEqual({ normal: [3, 1], hyperspace: [1, 0] });
  });

  it('honours a forced bulk home even when the pocket has room', async () => {
    await useLibrary([{ setKey: 'SOR', baseNumber: 59, count: 1, variants: { foil: 1 } }]);
    const result = await assignOrphanHome(await firstOrphan(), foil, 3, 'bulk', database);
    expect(result).toMatchObject({ assigned: 1, toBulk: 1 });
    expect(await rows()).toEqual({ foil: [1, 1] });
  });

  it('handles several copies, each judged against the pocket the last one left', async () => {
    await own(foil, 2);
    await useLibrary([{ setKey: 'SOR', baseNumber: 59, count: 3, variants: { normal: 3 } }]);
    const orphan = await firstOrphan();
    expect(orphan.count).toBe(3);

    const result = await assignOrphanHome(orphan, normal, 3, 'recommended', database);
    // The pocket holds 2 foils and had room for one more normal; the other two overflow.
    expect(result).toMatchObject({ assigned: 3, toBinder: 1, toBulk: 2 });
    expect(await rows()).toEqual({ foil: [2, 0], normal: [3, 2] });
    expect(await orphansNow()).toEqual([]);
  });

  it('materialises the printings of a ref that never recorded them', async () => {
    await own(foil, 3);
    await useLibrary([{ setKey: 'SOR', baseNumber: 59, count: 2 }]);
    const orphan = await firstOrphan();
    expect(orphan).toMatchObject({ variant: 'normal', count: 2 });

    await assignOrphanHome(orphan, normal, 3, 'recommended', database);
    expect((await readDeckLibrary(database)).customDecks[0]!.pulledCards[0]).toMatchObject({
      variants: { normal: 2 },
      fromBulk: { normal: 2 },
    });
    expect(await rows()).toEqual({ foil: [3, 0], normal: [2, 2] });
  });

  it('undo puts the collection and the deck library back exactly', async () => {
    await own(foil, 3);
    await useLibrary([{ setKey: 'SOR', baseNumber: 59, count: 1, variants: { normal: 1 } }]);
    const rowsBefore = await database.owned.toArray();
    const jsonBefore = (await database.deckLibrary.get('library'))!.json;

    const { before } = await assignOrphanHome(
      await firstOrphan(),
      normal,
      3,
      'recommended',
      database,
    );
    expect(await rows()).not.toEqual({ foil: [3, 0] });
    await undoAssign(before, database);

    expect(await database.owned.toArray()).toEqual(rowsBefore);
    expect((await database.deckLibrary.get('library'))!.json).toBe(jsonBefore);
    expect(await orphansNow()).toHaveLength(1);
  });

  it('changes nothing when the deck is gone', async () => {
    await useLibrary([{ setKey: 'SOR', baseNumber: 59, count: 1, variants: { normal: 1 } }]);
    const orphan = { ...(await firstOrphan()), deckId: 'missing' };
    await own(foil, 3);
    const result = await assignOrphanHome(orphan, normal, 3, 'bulk', database);
    expect(result.assigned).toBe(0);
    expect(await rows()).toEqual({ foil: [3, 0] });
  });
});
