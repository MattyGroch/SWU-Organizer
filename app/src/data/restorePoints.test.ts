import { beforeEach, describe, expect, it } from 'vitest';

import { applyImport } from './applyImport';
import { SwuDatabase } from './db';
import {
  ensureDailyPoint,
  listRestorePoints,
  restorePoint,
  takeRestorePoint,
  undoRestore,
} from './restorePoints';

let database: SwuDatabase;
beforeEach(async () => {
  database = new SwuDatabase(`restore-${Math.random()}`);
  await database.owned.bulkPut([
    {
      id: 'SOR:001',
      setKey: 'SOR',
      base: 1,
      num: '001',
      variant: 'normal',
      count: 2,
      updatedAt: 1,
    },
    {
      id: 'SOR:002',
      setKey: 'SOR',
      base: 2,
      num: '002',
      variant: 'normal',
      count: 1,
      bulk: 1,
      updatedAt: 1,
    },
  ]);
});

const DAY = 86_400_000;

describe('takeRestorePoint', () => {
  it('keeps the collection and decks, and summarizes them', async () => {
    await database.deckLibrary.put({
      id: 'library',
      json: JSON.stringify({ customDecks: [], preconOwnership: {} }),
      updatedAt: 1,
    });
    const point = await takeRestorePoint('Test', 'manual', database, 1000);
    expect(point?.summary).toEqual({ printings: 2, copies: 3, decks: 0 });
    expect(await listRestorePoints(database)).toHaveLength(1);
  });

  it('does not store the same collection twice, but a manual point is always kept', async () => {
    await takeRestorePoint('One', 'auto', database, 1000);
    await takeRestorePoint('Two', 'auto', database, 2000);
    expect(await listRestorePoints(database)).toHaveLength(1);
    await takeRestorePoint('Mine', 'manual', database, 3000);
    expect(await listRestorePoints(database)).toHaveLength(2);
  });
});

describe('ensureDailyPoint', () => {
  it('takes one when the newest is over a day old, and not before', async () => {
    expect(await ensureDailyPoint(database, 1000)).not.toBeNull();
    expect(await ensureDailyPoint(database, 1000 + 3_600_000)).toBeNull();
    await database.owned.update('SOR:001', { count: 9 });
    expect(await ensureDailyPoint(database, 1000 + DAY)).not.toBeNull();
  });

  it('does nothing for an empty collection', async () => {
    await database.owned.clear();
    expect(await ensureDailyPoint(database, 1000)).toBeNull();
  });
});

describe('restorePoint', () => {
  it('puts inventory back exactly, and undo returns what was there', async () => {
    const point = (await takeRestorePoint('Before', 'manual', database, 1000))!;
    await database.owned.clear();
    await database.owned.put({
      id: 'SOR:009',
      setKey: 'SOR',
      base: 9,
      num: '009',
      variant: 'normal',
      count: 4,
      updatedAt: 5,
    });

    const { undo } = await restorePoint(point, { inventory: true, decks: false }, database, 2000);
    const back = await database.owned.toArray();
    expect(back.map((r) => [r.id, r.count, r.bulk ?? 0]).sort()).toEqual([
      ['SOR:001', 2, 0],
      ['SOR:002', 1, 1],
    ]);

    await undoRestore(undo!, database, 3000);
    expect((await database.owned.toArray()).map((r) => r.id)).toEqual(['SOR:009']);
  });

  it('restores only the area chosen', async () => {
    const lib = (n: number) => JSON.stringify({ customDecks: [], preconOwnership: { x: n } });
    await database.deckLibrary.put({ id: 'library', json: lib(1), updatedAt: 1 });
    const point = (await takeRestorePoint('P', 'manual', database, 1000))!;
    await database.owned.update('SOR:001', { count: 7 });
    await database.deckLibrary.put({ id: 'library', json: lib(2), updatedAt: 2 });

    await restorePoint(point, { decks: true, inventory: false }, database, 2000);
    expect((await database.owned.get('SOR:001'))?.count).toBe(7);
    expect((await database.deckLibrary.get('library'))?.json).toBe(lib(1));
  });
});

describe('automatic points before risky actions', () => {
  it('an import takes one first', async () => {
    await applyImport([], 'replaceAll', { database, now: 5000 });
    const points = await listRestorePoints(database);
    expect(points).toHaveLength(1);
    expect(points[0]!.owned.map((r) => r.id).sort()).toEqual(['SOR:001', 'SOR:002']);
  });
});
