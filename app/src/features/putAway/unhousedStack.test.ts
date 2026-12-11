import { beforeEach, describe, expect, it } from 'vitest';

import { SwuDatabase } from '~/data/db';
import { logScan, stackCards } from '~/data/stacks';
import { parseSetCatalog, toLoadedSet } from '~/domain/catalog';

import { startUnhousedWalk } from './unhousedStack';

const sor = toLoadedSet(
  parseSetCatalog({
    setKey: 'SOR',
    label: 'Spark of Rebellion',
    cards: [
      {
        base: 1,
        name: 'Krennic',
        type: 'Leader',
        aspects: [],
        printings: [{ num: '001', variant: 'normal' }],
      },
      {
        base: 80,
        name: 'Nameless Scout',
        type: 'Unit',
        aspects: [],
        printings: [
          { num: '080', variant: 'normal' },
          { num: '300', variant: 'hyperspace' },
        ],
      },
    ],
  }),
  new Map(),
);
const sets = new Map([['SOR' as const, sor]]);

let database: SwuDatabase;
beforeEach(async () => {
  database = new SwuDatabase(`test-${crypto.randomUUID()}`);
  await database.open();
});

const own = (
  num: string,
  base: number,
  variant: 'normal' | 'hyperspace',
  count: number,
  extra: { bulk?: number; unhoused?: number } = {},
) =>
  database.owned.put({
    id: `SOR:${num}`,
    setKey: 'SOR',
    base,
    num,
    variant,
    count,
    updatedAt: 1,
    ...extra,
  });
const fates = async (id: string) =>
  (await stackCards(id, database)).map((c) => `${c.num}:${c.fate}`);

describe('startUnhousedWalk', () => {
  it('makes a stack of the unhoused cards, closed so scans never join it', async () => {
    await own('001', 1, 'normal', 1, { unhoused: 1 });
    const id = await startUnhousedWalk(sets, database, 5);
    const stack = (await database.stacks.get(id!))!;
    expect(stack).toMatchObject({ fromUnhoused: true, closedAt: 5, step: 0 });
    expect(await fates(id!)).toEqual(['001:binder']);
  });

  it('judges each copy as the ones before it leave the pocket: the extra goes to bulk', async () => {
    // The scout's pocket holds 3; two are in the binder, three more have no home.
    await own('080', 80, 'normal', 5, { unhoused: 3 });
    await database.owned.update('SOR:080', { count: 5 });
    const id = await startUnhousedWalk(sets, database);
    expect(await fates(id!)).toEqual(['080:binder', '080:bulk', '080:bulk']);
  });

  it('sends a better printing to the binder, with the weaker copy it replaces', async () => {
    await own('080', 80, 'normal', 3);
    await own('300', 80, 'hyperspace', 1, { unhoused: 1 });
    const id = await startUnhousedWalk(sets, database);
    const [card] = await stackCards(id!, database);
    expect(card).toMatchObject({ num: '300', fate: 'binder', swapOut: { num: '080' } });
  });

  it('leaves copies a waiting stack already holds to that stack', async () => {
    await own('001', 1, 'normal', 1, { unhoused: 1 });
    await own('080', 80, 'normal', 1, { unhoused: 1 });
    await logScan(
      { setKey: 'SOR', base: 1, num: '001', variant: 'normal', fate: 'binder' },
      { database },
    );
    const id = await startUnhousedWalk(sets, database);
    expect(await fates(id!)).toEqual(['080:binder']);
  });

  it('opens the waiting stack when it already covers every unhoused copy', async () => {
    await own('001', 1, 'normal', 1, { unhoused: 1 });
    await logScan(
      { setKey: 'SOR', base: 1, num: '001', variant: 'normal', fate: 'binder' },
      { database },
    );
    const existing = (await database.stacks.toArray())[0]!.id;
    expect(await startUnhousedWalk(sets, database)).toBe(existing);
    expect(await database.stacks.count()).toBe(1);
  });

  it('does nothing when no card needs a home', async () => {
    await own('001', 1, 'normal', 1);
    expect(await startUnhousedWalk(sets, database)).toBeNull();
    expect(await database.stacks.count()).toBe(0);
  });
});
