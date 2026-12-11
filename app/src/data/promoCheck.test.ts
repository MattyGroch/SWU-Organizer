import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';

import { db, type OwnedPrinting } from './db';
import { assignPromoCopies } from './promoCheck';
import { restoreCard } from './pocket';

const OPTIONS = ['P25-95', 'G25-2'];
const promo = (num: string, count: number, extra: Partial<OwnedPrinting> = {}): OwnedPrinting => ({
  id: `LOF:${num}`,
  setKey: 'LOF',
  base: 39,
  num,
  variant: 'promo',
  count,
  updatedAt: 1,
  ...extra,
});
const assign = (counts: Record<string, number>) =>
  assignPromoCopies('LOF', 39, 'promo', counts, OPTIONS, db, 5);

describe('assignPromoCopies', () => {
  beforeEach(async () => {
    await db.open();
    await db.owned.clear();
  });

  it('moves copies to the version they really are and marks them confirmed', async () => {
    await db.owned.put(promo('P25-95', 3));
    const result = await assign({ 'P25-95': 1, 'G25-2': 2 });
    expect(result.changed).toBe(true);
    expect(await db.owned.get('LOF:P25-95')).toMatchObject({ count: 1, checked: true });
    expect(await db.owned.get('LOF:G25-2')).toMatchObject({
      count: 2,
      variant: 'promo',
      base: 39,
      checked: true,
    });
  });

  it('removes a row left with no copies', async () => {
    await db.owned.put(promo('P25-95', 1));
    await assign({ 'G25-2': 1 });
    expect(await db.owned.get('LOF:P25-95')).toBeUndefined();
    expect(await db.owned.get('LOF:G25-2')).toMatchObject({ count: 1 });
  });

  it('keeps every copy in its home: unhoused stay unhoused, bulk stay in the box', async () => {
    await db.owned.put(promo('P25-95', 3, { unhoused: 1, bulk: 1 }));
    await assign({ 'P25-95': 1, 'G25-2': 2 });
    const rows = await db.owned.toArray();
    const sum = (key: 'count' | 'bulk' | 'unhoused') =>
      rows.reduce((total, r) => total + (r[key] ?? 0), 0);
    // Whatever row holds them, the card's homes are what they were.
    expect([sum('count'), sum('bulk'), sum('unhoused')]).toEqual([3, 1, 1]);
    for (const row of rows) {
      expect((row.bulk ?? 0) + (row.unhoused ?? 0)).toBeLessThanOrEqual(row.count);
    }
  });

  it('confirms in place when the counts are unchanged, and touches no home', async () => {
    await db.owned.put(promo('P25-95', 2, { unhoused: 1 }));
    await assign({ 'P25-95': 2 });
    expect(await db.owned.get('LOF:P25-95')).toMatchObject({
      count: 2,
      unhoused: 1,
      checked: true,
    });
  });

  it('refuses counts that do not add up, or a number that is not an option', async () => {
    await db.owned.put(promo('P25-95', 2));
    expect((await assign({ 'P25-95': 1 })).changed).toBe(false);
    expect((await assign({ 'P25-95': 1, 'G25-9': 1 })).changed).toBe(false);
    expect(await db.owned.get('LOF:P25-95')).toEqual(promo('P25-95', 2));
  });

  it('leaves other variants of the card alone', async () => {
    await db.owned.bulkPut([
      promo('P25-95', 1),
      { ...promo('039', 2), variant: 'normal', unhoused: 2 },
    ]);
    await assign({ 'G25-2': 1 });
    expect(await db.owned.get('LOF:039')).toMatchObject({ count: 2, unhoused: 2 });
  });

  it('can be undone exactly', async () => {
    await db.owned.put(promo('P25-95', 2, { bulk: 1 }));
    const { before } = await assign({ 'G25-2': 2 });
    await restoreCard(before, db);
    expect(await db.owned.toArray()).toEqual([promo('P25-95', 2, { bulk: 1 })]);
  });
});
