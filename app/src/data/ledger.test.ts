import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { db, SwuDatabase, type OwnedPrinting } from './db';
import { writeDeckLibrary } from './deckLibrary';
import { rebuildLedger, startLedger } from './ledger';
import type { SavedDeck } from '~/domain/decks';

const own = (num: string, variant: OwnedPrinting['variant'], count: number, bulk?: number) =>
  ({
    id: `SOR:${num}`,
    setKey: 'SOR',
    base: 5,
    num,
    variant,
    count,
    ...(bulk && { bulk }),
    updatedAt: 1,
  }) as OwnedPrinting;
const ref = (baseNumber: number, count = 1) => ({ setKey: 'SOR', baseNumber, count });
const deck = (pulled: SavedDeck['pulledCards']) =>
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
    mainDeck: [ref(5, 2)],
    sideboard: [],
  }) as unknown as SavedDeck;

const homes = async () =>
  Object.fromEntries((await db.ledger.toArray()).map((r) => [r.id, r.count]));

describe('the stored ledger', () => {
  beforeEach(async () => {
    await db.open();
    await db.owned.clear();
    await db.deckLibrary.clear();
    await db.ledger.clear();
  });

  it('is built from the collection and decks, and rebuilding twice changes nothing', async () => {
    await db.owned.bulkPut([own('005', 'normal', 4, 1), own('005F', 'foil', 1)]);
    await writeDeckLibrary({
      customDecks: [deck([{ setKey: 'SOR', baseNumber: 5, count: 2, variants: { normal: 2 } }])],
      preconOwnership: {},
    });
    const first = await rebuildLedger(db);
    const stored = await homes();
    expect(stored).toEqual({
      'SOR:005@binder': 1,
      'SOR:005@bulk': 1,
      'SOR:005@deck:d1:main': 2,
      'SOR:005F@binder': 1,
    });
    expect(await rebuildLedger(db)).toEqual(first);
    expect(await homes()).toEqual(stored);
  });

  it('stores a deck copy nobody owns as unverified, never as owned', async () => {
    await db.owned.put(own('005', 'normal', 1));
    await writeDeckLibrary({
      customDecks: [deck([{ setKey: 'SOR', baseNumber: 5, count: 2, variants: { normal: 2 } }])],
      preconOwnership: {},
    });
    expect(await rebuildLedger(db)).toEqual({ rows: 2, unverified: 1 });
    const unverified = await db.ledger.filter((r) => !!r.unverified).toArray();
    expect(unverified).toEqual([
      expect.objectContaining({ count: 1, deckId: 'd1', home: 'deck:d1:main', num: '' }),
    ]);
  });

  it('never changes the collection or the decks', async () => {
    await db.owned.put(own('005', 'normal', 2));
    const before = await db.owned.toArray();
    await rebuildLedger(db);
    expect(await db.owned.toArray()).toEqual(before);
  });

  describe('kept current', () => {
    let stop = () => {};
    afterEach(() => stop());

    it('is rebuilt after the collection changes, including a silent write', async () => {
      stop = startLedger(db, 10);
      await db.owned.put(own('005', 'normal', 2));
      await expect.poll(async () => (await homes())['SOR:005@binder'], { timeout: 2000 }).toBe(2);
      await db.owned.put(own('005', 'normal', 3, 1));
      await expect.poll(async () => (await homes())['SOR:005@bulk'], { timeout: 2000 }).toBe(1);
    });

    it('stops rebuilding once stopped', async () => {
      stop = startLedger(db, 10);
      stop();
      await db.owned.put(own('005', 'normal', 2));
      await new Promise((resolve) => setTimeout(resolve, 80));
      expect(await homes()).toEqual({});
    });
  });
});

describe('upgrading an existing collection to the ledger', () => {
  it('keeps every owned row and the deck library, and builds the ledger from them', async () => {
    const name = 'swu-upgrade-test';
    await Dexie.delete(name);

    // The database as it was before the ledger: version 4, with real-looking data.
    const old = new Dexie(name);
    old.version(1).stores({
      owned: 'id, setKey, base, variant, [setKey+base]',
      deckLibrary: 'id',
      meta: 'key',
    });
    old.version(2).stores({ cardImages: 'url, fetchedAt' });
    old.version(3).stores({ intakeBatches: 'id, createdAt, deckId', intakeLines: 'id, batchId' });
    old.version(4).stores({ stacks: 'id, createdAt', stackCards: 'id, stackId' });
    await old.open();
    await old.table('owned').bulkPut([own('005', 'normal', 3, 1), own('005F', 'foil', 2)]);
    await old
      .table('deckLibrary')
      .put({
        id: 'library',
        json: JSON.stringify({ customDecks: [], preconOwnership: {} }),
        updatedAt: 1,
      });
    old.close();

    const upgraded = new SwuDatabase(name);
    await upgraded.open();
    expect((await upgraded.owned.toArray()).map((r) => [r.id, r.count, r.bulk])).toEqual([
      ['SOR:005', 3, 1],
      ['SOR:005F', 2, undefined],
    ]);
    expect(await upgraded.ledger.count()).toBe(0);

    await rebuildLedger(upgraded);
    expect((await upgraded.ledger.toArray()).reduce((sum, r) => sum + r.count, 0)).toBe(5);
    upgraded.close();
    await Dexie.delete(name);
  });
});
