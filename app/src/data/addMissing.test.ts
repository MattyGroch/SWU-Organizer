import { beforeEach, describe, expect, it } from 'vitest';

import { addDeckCopies } from './addMissing';
import { SwuDatabase } from './db';
import { restoreCard } from './pocket';

let database: SwuDatabase;
const foil = { num: '059F', variant: 'foil' } as never;

beforeEach(async () => {
  database = new SwuDatabase(`test-${crypto.randomUUID()}`);
  await database.open();
});

describe('addDeckCopies', () => {
  it('adds a row for a printing nobody owned', async () => {
    await addDeckCopies('SOR', 59, foil, 2, database);
    expect(await database.owned.get('SOR:059F')).toMatchObject({
      setKey: 'SOR',
      base: 59,
      num: '059F',
      variant: 'foil',
      count: 2,
    });
  });

  it('adds beside copies already owned, keeping bulk and unhoused as they were', async () => {
    await database.owned.put({
      id: 'SOR:059F',
      setKey: 'SOR',
      base: 59,
      num: '059F',
      variant: 'foil',
      count: 3,
      bulk: 1,
      unhoused: 1,
      updatedAt: 1,
    });
    await addDeckCopies('SOR', 59, foil, 1, database);
    expect(await database.owned.get('SOR:059F')).toMatchObject({ count: 4, bulk: 1, unhoused: 1 });
  });

  it('can be undone exactly', async () => {
    await database.owned.put({
      id: 'SOR:059',
      setKey: 'SOR',
      base: 59,
      num: '059',
      variant: 'normal',
      count: 1,
      updatedAt: 1,
    });
    const before = await database.owned.toArray();
    const snapshot = await addDeckCopies('SOR', 59, foil, 2, database);
    expect(await database.owned.count()).toBe(2);
    await restoreCard(snapshot, database);
    expect(await database.owned.toArray()).toEqual(before);
  });
});
