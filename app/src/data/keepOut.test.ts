import { beforeEach, describe, expect, it } from 'vitest';

import { SwuDatabase, type OwnedPrinting } from './db';
import { setKeepOut } from './keepOut';

const row = (extra: Partial<OwnedPrinting> = {}): OwnedPrinting => ({
  id: 'LOF:P25-95',
  setKey: 'LOF',
  base: 39,
  num: 'P25-95',
  variant: 'promo',
  count: 2,
  bulk: 1,
  updatedAt: 1,
  ...extra,
});

describe('setKeepOut', () => {
  let database: SwuDatabase;
  beforeEach(async () => {
    database = new SwuDatabase(`test-${crypto.randomUUID()}`);
    await database.open();
  });

  it('marks every copy of a printing, changing no count or home', async () => {
    await database.owned.put(row());
    expect(await setKeepOut('LOF', 'P25-95', true, database, 9)).toBe(true);
    expect(await database.owned.get('LOF:P25-95')).toEqual(row({ keepOut: true, updatedAt: 9 }));
  });

  it('allows it again, and does nothing when it is already as asked', async () => {
    await database.owned.put(row({ keepOut: true }));
    expect(await setKeepOut('LOF', 'P25-95', true, database)).toBe(false);
    expect(await setKeepOut('LOF', 'P25-95', false, database, 9)).toBe(true);
    expect((await database.owned.get('LOF:P25-95'))?.keepOut).toBeUndefined();
  });

  it('does nothing for a printing that is not owned', async () => {
    expect(await setKeepOut('LOF', 'P25-95', true, database)).toBe(false);
    expect(await database.owned.count()).toBe(0);
  });

  it('applies to one printing, not its card’s other promo', async () => {
    await database.owned.bulkPut([row(), row({ id: 'LOF:G25-2', num: 'G25-2' })]);
    await setKeepOut('LOF', 'P25-95', true, database);
    expect((await database.owned.get('LOF:G25-2'))?.keepOut).toBeUndefined();
  });
});
