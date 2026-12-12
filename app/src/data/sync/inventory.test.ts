import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetChangeListeners } from '../changes';
import { SwuDatabase } from '../db';
import { adjustPrinting, defaultPrinting, printingFor } from '../inventory';
import { parseSetCatalog, toLoadedSet, type LoadedSet } from '~/domain/catalog';

import {
  applyInventoryPayload,
  createInventorySync,
  payloadToOwned,
  snapshotSet,
} from './inventory';

function makeSet(): LoadedSet {
  return toLoadedSet(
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
}

function makeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
  } as Storage;
}

let database: SwuDatabase;
const set = makeSet();

beforeEach(async () => {
  database = new SwuDatabase(`test-${crypto.randomUUID()}`);
  await database.open();
});

afterEach(() => resetChangeListeners());

describe('snapshotSet', () => {
  it('serialises a set as printing number to count', async () => {
    await adjustPrinting('SOR', 59, printingFor(set, 59, 'normal')!, 3, database);
    await adjustPrinting('SOR', 59, printingFor(set, 59, 'foil')!, 1, database);

    // The same Record<string, number> shape the server already accepts.
    expect(await snapshotSet('SOR', database)).toEqual({ '059': 3, '059F': 1 });
  });

  it('is empty for an untouched set', async () => {
    expect(await snapshotSet('LOF', database)).toEqual({});
  });
});

describe('applyInventoryPayload', () => {
  it('writes printings and replaces the set', async () => {
    await adjustPrinting('SOR', 59, printingFor(set, 59, 'normal')!, 5, database);
    await applyInventoryPayload('SOR', { '324': 2 }, set, database);

    const rows = await database.owned.toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ num: '324', variant: 'hyperspace', count: 2 });
  });

  it('refuses a payload with printings this catalog does not know, changing nothing', async () => {
    await adjustPrinting('SOR', 59, printingFor(set, 59, 'normal')!, 3, database);
    // Another device on a newer catalog. Storing only the known part, and then claiming
    // the server's version, is how a whole set was lost.
    await expect(
      applyInventoryPayload('SOR', { '059': 2, '9999': 1 }, set, database),
    ).rejects.toThrow(/9999/);

    const rows = await database.owned.toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ num: '059', count: 3 });
  });

  it('refuses when the catalog is unavailable, leaving the set alone', async () => {
    await adjustPrinting('SOR', 59, printingFor(set, 59, 'normal')!, 3, database);
    await expect(applyInventoryPayload('SOR', { '324': 9 }, undefined, database)).rejects.toThrow(
      /not loaded/,
    );

    expect((await database.owned.toArray())[0]!.count).toBe(3);
  });

  it('keeps each promo number as its own printing, never collapsing one onto another', async () => {
    const withPromo = toLoadedSet(
      parseSetCatalog({
        setKey: 'LOF',
        label: 'LOF',
        cards: [
          {
            base: 79,
            name: 'Promo Card',
            type: 'Unit',
            aspects: [],
            printings: [
              { num: '079', variant: 'normal' },
              { num: 'P25-79', variant: 'promo', aliases: ['1050'] },
            ],
          },
        ],
      }),
      new Map(),
    );
    // Two promos of the same card, held as different copies.
    await applyInventoryPayload(
      'LOF',
      { '1050': 1, '1050@bulk': 1, 'P25-79': 2 },
      withPromo,
      database,
    );

    const rows = (await database.owned.toArray()).sort((a, b) => a.num.localeCompare(b.num));
    expect(rows.map((r) => [r.num, r.variant, r.count, r.bulk])).toEqual([
      ['1050', 'promo', 1, 1],
      ['P25-79', 'promo', 2, undefined],
    ]);
  });

  it('ignores non-positive counts', async () => {
    await applyInventoryPayload('SOR', { '059': 0, '324': -1 }, set, database);
    expect(await database.owned.count()).toBe(0);
  });
});

describe('payloadToOwned', () => {
  it('resolves rows, with bulk copies, without touching the database', async () => {
    const { rows, unknown } = payloadToOwned('SOR', { '059': 3, '059@bulk': 1, '324': 1 }, set, 5);
    expect(unknown).toEqual([]);
    expect([...rows].sort((a, b) => a.id.localeCompare(b.id))).toEqual([
      {
        id: 'SOR:059',
        setKey: 'SOR',
        base: 59,
        num: '059',
        variant: 'normal',
        count: 3,
        bulk: 1,
        updatedAt: 5,
      },
      {
        id: 'SOR:324',
        setKey: 'SOR',
        base: 59,
        num: '324',
        variant: 'hyperspace',
        count: 1,
        updatedAt: 5,
      },
    ]);
    expect(await database.owned.count()).toBe(0);
  });

  it('reports printings this catalog does not know, and keeps the rest', () => {
    const { rows, unknown } = payloadToOwned('SOR', { '059': 1, '999': 2 }, set);
    expect(unknown).toEqual(['999']);
    expect(rows.map((r) => r.num)).toEqual(['059']);
  });

  it('gives the rows applyInventoryPayload stores', async () => {
    const payload = { '059': 2, '059F': 1, '059@bulk': 1 };
    await applyInventoryPayload('SOR', payload, set, database, 7);
    expect(await database.owned.toArray()).toEqual(payloadToOwned('SOR', payload, set, 7).rows);
  });
});

describe('createInventorySync', () => {
  it('queues a push when a local write happens', async () => {
    const fetchFn = vi.fn(
      async () => new Response(JSON.stringify({ version: 1 }), { status: 200 }),
    );
    const sync = createInventorySync({
      getSet: () => set,
      storage: makeStorage(),
      fetchFn: fetchFn as unknown as typeof fetch,
      database,
    });
    const stop = sync.start();

    await adjustPrinting('SOR', 59, defaultPrinting(set, 59)!, 2, database);

    // The change handler reads the set back from IndexedDB, so it lands a few ticks later
    // — one tick was usually, but not always, enough under a loaded test run.
    await vi.waitFor(() => expect(sync.getState().pending.SOR).toEqual({ '059': 2 }));
    stop();
    sync.dispose();
  });

  it('stops queueing once unsubscribed', async () => {
    const sync = createInventorySync({
      getSet: () => set,
      storage: makeStorage(),
      fetchFn: vi.fn() as unknown as typeof fetch,
      database,
    });
    sync.start()();

    await adjustPrinting('SOR', 59, defaultPrinting(set, 59)!, 1, database);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(sync.hasPending()).toBe(false);
    sync.dispose();
  });

  it('does not re-queue a value it just applied from the server', async () => {
    const sync = createInventorySync({
      getSet: () => set,
      storage: makeStorage(),
      fetchFn: vi.fn() as unknown as typeof fetch,
      database,
    });
    const stop = sync.start();

    // Applying a remote value must not look like a local write, or the two devices
    // would push each other's data back and forth forever.
    await sync.applyRemote('SOR', { '324': 3 }, 5);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(sync.hasPending()).toBe(false);
    expect((await database.owned.toArray())[0]!.num).toBe('324');

    stop();
    sync.dispose();
  });
});

describe('bulk copies in sync payloads', () => {
  it('sends them under their own key and reads them back', async () => {
    await database.owned.put({
      id: 'SOR:059',
      setKey: 'SOR',
      base: 59,
      num: '059',
      variant: 'normal',
      count: 4,
      bulk: 1,
      updatedAt: 0,
    });
    const payload = await snapshotSet('SOR', database);
    expect(payload).toEqual({ '059': 4, '059@bulk': 1 });

    await database.owned.clear();
    await applyInventoryPayload('SOR', payload, set, database);
    expect(await database.owned.toArray()).toEqual([
      expect.objectContaining({ num: '059', count: 4, bulk: 1 }),
    ]);
  });

  it('never keeps more in bulk than owned after a merge', async () => {
    await applyInventoryPayload('SOR', { '059': 1, '059@bulk': 3 }, set, database);
    expect(await database.owned.get('SOR:059')).toMatchObject({ count: 1, bulk: 1 });
  });
});

describe('unhoused copies on the wire', () => {
  it('rides along as "<num>@unhoused", like bulk', async () => {
    await database.owned.put({
      id: 'SOR:059',
      setKey: 'SOR',
      base: 59,
      num: '059',
      variant: 'normal',
      count: 5,
      bulk: 1,
      unhoused: 2,
      updatedAt: 1,
    });
    expect(await snapshotSet('SOR', database)).toEqual({
      '059': 5,
      '059@bulk': 1,
      '059@unhoused': 2,
    });
  });

  it('reads them back, and keeps a payload without them exactly as before', () => {
    const { rows, unknown } = payloadToOwned('SOR', { '059': 5, '059@unhoused': 2, '324': 1 }, set);
    expect(unknown).toEqual([]);
    expect(rows.find((r) => r.num === '059')).toMatchObject({ count: 5, unhoused: 2 });
    expect(rows.find((r) => r.num === '324')!.unhoused).toBeUndefined();
  });

  it('never keeps more unhoused than are left after the bulk box', () => {
    const { rows } = payloadToOwned('SOR', { '059': 3, '059@bulk': 2, '059@unhoused': 5 }, set);
    expect(rows[0]).toMatchObject({ count: 3, bulk: 2, unhoused: 1 });
  });

  it('round-trips through the database', async () => {
    await applyInventoryPayload(
      'SOR',
      { '059': 4, '059@bulk': 1, '059@unhoused': 2 },
      set,
      database,
    );
    expect(await snapshotSet('SOR', database)).toEqual({
      '059': 4,
      '059@bulk': 1,
      '059@unhoused': 2,
    });
  });

  it('merges one device unhousing a copy with another adding one', async () => {
    const { mergeInventory } = await import('~/domain/syncMerge');
    const base = { '059': 3 };
    const unhoused = { '059': 3, '059@unhoused': 1 };
    const added = { '059': 4 };
    expect(mergeInventory(unhoused, added, base)).toEqual({ '059': 4, '059@unhoused': 1 });
  });
});

describe('confirmed promos on the wire', () => {
  const lofSet = toLoadedSet(
    parseSetCatalog({
      setKey: 'LOF',
      label: 'LOF',
      cards: [
        {
          base: 39,
          name: 'Darth Sidious',
          type: 'Unit',
          aspects: [],
          printings: [
            { num: '039', variant: 'normal' },
            { num: 'P25-95', variant: 'promo', aliases: ['G25-2'] },
          ],
        },
      ],
    }),
    new Map(),
  );

  it('rides along as "<num>@checked" and reads back', async () => {
    await applyInventoryPayload(
      'LOF',
      { 'P25-95': 1, 'G25-2': 2, 'G25-2@checked': 1 },
      lofSet,
      database,
    );
    expect((await database.owned.get('LOF:G25-2'))?.checked).toBe(true);
    expect((await database.owned.get('LOF:P25-95'))?.checked).toBeUndefined();
    expect(await snapshotSet('LOF', database)).toEqual({
      'P25-95': 1,
      'G25-2': 2,
      'G25-2@checked': 1,
    });
  });

  it('is not mistaken for a printing, and a payload without it is read as before', () => {
    const { rows, unknown } = payloadToOwned('LOF', { 'P25-95': 1, 'P25-95@checked': 1 }, lofSet);
    expect(unknown).toEqual([]);
    expect(rows).toHaveLength(1);
    expect(payloadToOwned('LOF', { 'P25-95': 1 }, lofSet).rows[0]!.checked).toBeUndefined();
  });
});

describe('keep-out on the wire', () => {
  it('rides along as "<num>@keepout" and reads back, beside the other keys', async () => {
    await applyInventoryPayload(
      'SOR',
      { '059': 2, '059@bulk': 1, '059@keepout': 1 },
      set,
      database,
    );
    expect(await database.owned.get('SOR:059')).toMatchObject({ count: 2, bulk: 1, keepOut: true });
    expect(await snapshotSet('SOR', database)).toEqual({
      '059': 2,
      '059@bulk': 1,
      '059@keepout': 1,
    });
  });

  it('is not mistaken for a printing, and its absence reads as before', () => {
    const { rows, unknown } = payloadToOwned('SOR', { '059': 1, '059@keepout': 1 }, set);
    expect(unknown).toEqual([]);
    expect(rows[0]!.keepOut).toBe(true);
    expect(payloadToOwned('SOR', { '059': 1 }, set).rows[0]!.keepOut).toBeUndefined();
  });
});
