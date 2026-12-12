import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { applyImport } from './applyImport';
import { installChangeLog, listChanges, pruneChangeLog, withAction } from './changeLog';
import { SwuDatabase } from './db';
import { writeDeckLibraryQuietly } from './deckLibrary';

let database: SwuDatabase;
let stop: () => void;
beforeEach(async () => {
  database = new SwuDatabase(`log-${crypto.randomUUID()}`);
  await database.open();
  stop = installChangeLog(database);
});
afterEach(() => stop());

const row = (num: string, count: number, extra = {}) => ({
  id: `SOR:${num}`,
  setKey: 'SOR',
  base: Number(num),
  num,
  variant: 'normal' as const,
  count,
  updatedAt: 1,
  ...extra,
});

/** The log is written just after a transaction completes. */
const settle = () => new Promise((r) => setTimeout(r, 30));

describe('the change log', () => {
  it('records a new row, an edit and a removal', async () => {
    await database.owned.put(row('001', 1));
    await settle();
    await database.owned.update('SOR:001', { count: 3 });
    await settle();
    await database.owned.delete('SOR:001');
    await settle();
    const log = (await listChanges(50, database)).reverse();
    expect(
      log.map((e) => [
        e.before && 'count' in e.before ? e.before.count : null,
        e.after && 'count' in e.after ? e.after.count : null,
      ]),
    ).toEqual([
      [null, 1],
      [1, 3],
      [3, null],
    ]);
  });

  it('does not log a write that changes nothing but the timestamp', async () => {
    await database.owned.put(row('001', 2));
    await settle();
    await database.owned.put(row('001', 2, { updatedAt: 99 }));
    await settle();
    expect(await listChanges(50, database)).toHaveLength(1);
  });

  it('logs nothing when a transaction deletes a set and puts the same rows back', async () => {
    await database.owned.bulkPut([row('001', 1), row('002', 2)]);
    await settle();
    await database.transaction('rw', database.owned, async () => {
      await database.owned.where('setKey').equals('SOR').delete();
      await database.owned.bulkPut([row('001', 1, { updatedAt: 7 }), row('002', 5)]);
    });
    await settle();
    const log = await listChanges(50, database);
    // Two from the first write; one more for the row that really changed.
    expect(log).toHaveLength(3);
    expect(log[0]!.key).toBe('SOR:002');
  });

  it('groups a labelled action and names its source', async () => {
    await withAction('Bulk fill', async () => {
      await database.owned.put(row('001', 1));
      await database.owned.put(row('002', 1));
    });
    await settle();
    const log = await listChanges(50, database);
    expect(new Set(log.map((e) => e.groupId)).size).toBe(1);
    expect(log.every((e) => e.source === 'Bulk fill')).toBe(true);
  });

  it('labels writes outside any action as an edit', async () => {
    await database.owned.put(row('001', 1));
    await settle();
    expect((await listChanges(5, database))[0]!.source).toBe('Edit');
  });

  it('sees an import replacing the collection', async () => {
    await database.owned.bulkPut([row('001', 1), row('002', 2)]);
    await settle();
    await applyImport([], 'replaceAll', { database });
    await settle();
    const removed = (await listChanges(50, database)).filter((e) => e.source === 'Import');
    expect(removed.map((e) => e.key).sort()).toEqual(['SOR:001', 'SOR:002']);
    expect(removed.every((e) => e.after === null)).toBe(true);
  });

  it('logs each deck that changed, with its before and after', async () => {
    const ref = { setKey: 'SOR', baseNumber: 1, count: 1 };
    const deck = (name: string) => ({
      leader: ref,
      base: ref,
      mainDeck: [],
      sideboard: [],
      id: 'd1',
      name,
      createdAt: 'x',
      updatedAt: 'x',
      physical: false,
      copies: 1,
      sourceText: '',
      constructed: false,
    });
    await writeDeckLibraryQuietly(
      { customDecks: [deck('One')], preconOwnership: {} } as never,
      database,
    );
    await settle();
    await writeDeckLibraryQuietly(
      { customDecks: [deck('Two')], preconOwnership: {} } as never,
      database,
    );
    await settle();
    const log = (await listChanges(10, database)).filter((e) => e.area === 'decks');
    expect(log).toHaveLength(2);
    expect((log[0]!.after as { name: string }).name).toBe('Two');
    expect((log[0]!.before as { name: string }).name).toBe('One');
  });
});

describe('pruneChangeLog', () => {
  it('drops entries older than 90 days', async () => {
    await database.changeLog.bulkAdd([
      {
        id: 'old',
        at: 1000,
        groupId: 'g',
        source: 'Edit',
        area: 'inventory',
        key: 'a',
        before: null,
        after: null,
      },
      {
        id: 'new',
        at: Date.now(),
        groupId: 'g',
        source: 'Edit',
        area: 'inventory',
        key: 'b',
        before: null,
        after: null,
      },
    ]);
    await pruneChangeLog(database);
    expect((await database.changeLog.toArray()).map((e) => e.id)).toEqual(['new']);
  });
});
