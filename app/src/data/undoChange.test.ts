import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { installChangeLog, listChanges, withAction } from './changeLog';
import { SwuDatabase } from './db';
import { writeDeckLibraryQuietly } from './deckLibrary';
import { listRestorePoints } from './restorePoints';
import { undoEntries } from './undoChange';

let database: SwuDatabase;
let stop: () => void;
beforeEach(async () => {
  database = new SwuDatabase(`undo-${crypto.randomUUID()}`);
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

const settle = () => new Promise((r) => setTimeout(r, 30));
const entriesOf = async (source?: string) =>
  (await listChanges(100, database)).filter((e) => !source || e.source === source).reverse();

const ref = { setKey: 'SOR', baseNumber: 1, count: 1 };
const deck = (name: string, extra = {}) => ({
  leader: ref,
  base: ref,
  mainDeck: [],
  sideboard: [],
  pulledCards: [],
  id: 'd1',
  name,
  createdAt: 'x',
  updatedAt: 'x',
  physical: false,
  copies: 1,
  sourceText: '',
  constructed: false,
  ...extra,
});
const library = (...decks: ReturnType<typeof deck>[]) =>
  ({ customDecks: decks, preconOwnership: {} }) as never;

describe('undoing inventory changes', () => {
  it('puts a row back to its value before, and removes a row that was added', async () => {
    await database.owned.put(row('001', 2));
    await settle();
    await database.owned.update('SOR:001', { count: 5 });
    await database.owned.put(row('002', 1));
    await settle();
    const [, edit, added] = await entriesOf();

    const result = await undoEntries([edit!, added!], {}, database);
    expect(result).toMatchObject({ undone: 2, conflicts: [] });
    expect((await database.owned.get('SOR:001'))?.count).toBe(2);
    expect(await database.owned.get('SOR:002')).toBeUndefined();
  });

  it('brings back a removed row with its home', async () => {
    await database.owned.put(row('001', 3, { bulk: 2 }));
    await settle();
    await database.owned.delete('SOR:001');
    await settle();
    const removed = (await entriesOf()).at(-1)!;
    await undoEntries([removed], {}, database);
    const back = await database.owned.get('SOR:001');
    expect([back?.count, back?.bulk]).toEqual([3, 2]);
  });

  it('leaves a card alone that has changed since, unless forced', async () => {
    await database.owned.put(row('001', 2));
    await settle();
    await database.owned.update('SOR:001', { count: 5 });
    await settle();
    const first = (await entriesOf())[1]!;
    await database.owned.update('SOR:001', { count: 9 });
    await settle();

    const skipped = await undoEntries([first], {}, database);
    expect(skipped.undone).toBe(0);
    expect(skipped.conflicts).toHaveLength(1);
    expect((await database.owned.get('SOR:001'))?.count).toBe(9);

    const forced = await undoEntries([first], { force: true }, database);
    expect(forced.undone).toBe(1);
    expect((await database.owned.get('SOR:001'))?.count).toBe(2);
  });

  it('undoes a whole action, stepping a card changed twice back through both', async () => {
    await database.owned.put(row('001', 1));
    await settle();
    await withAction('Bulk change', async () => {
      await database.owned.update('SOR:001', { count: 4 });
      await database.owned.put(row('002', 2));
    });
    await settle();
    await withAction('Bulk change', async () => {
      await database.owned.update('SOR:001', { count: 6 });
    });
    await settle();
    const bulk = await entriesOf('Bulk change');
    const result = await undoEntries(bulk, {}, database);
    expect(result.undone).toBe(3);
    expect((await database.owned.get('SOR:001'))?.count).toBe(1);
    expect(await database.owned.get('SOR:002')).toBeUndefined();
  });

  it('is logged as an Undo, marks the entry, and cannot be undone twice', async () => {
    await database.owned.put(row('001', 2));
    await settle();
    const [added] = await entriesOf();
    await undoEntries([added!], {}, database);
    await settle();
    expect((await database.changeLog.get(added!.id))?.undone).toBeGreaterThan(0);
    expect((await entriesOf('Undo')).map((e) => e.key)).toEqual(['SOR:001']);
    const again = await undoEntries([added!], {}, database);
    expect(again).toMatchObject({ undone: 0, alreadyUndone: 1 });
  });

  it('takes a restore point first', async () => {
    await database.owned.put(row('001', 2));
    await settle();
    await undoEntries(await entriesOf(), {}, database);
    expect((await listRestorePoints(database))[0]?.reason).toBe('Before undoing changes');
  });
});

describe('undoing deck changes', () => {
  it('reverts a deck edit, and recreates a deleted deck', async () => {
    await writeDeckLibraryQuietly(library(deck('One')), database);
    await settle();
    await writeDeckLibraryQuietly(library(deck('Two')), database);
    await settle();
    await writeDeckLibraryQuietly(library(), database);
    await settle();
    const [, , deleted] = await entriesOf();

    expect((await undoEntries([deleted!], {}, database)).undone).toBe(1);
    let names = JSON.parse((await database.deckLibrary.get('library'))!.json).customDecks.map(
      (d: { name: string }) => d.name,
    );
    expect(names).toEqual(['Two']);

    const [, edit] = await entriesOf();
    expect((await undoEntries([edit!], {}, database)).undone).toBe(1);
    names = JSON.parse((await database.deckLibrary.get('library'))!.json).customDecks.map(
      (d: { name: string }) => d.name,
    );
    expect(names).toEqual(['One']);
  });

  it('keeps the rest of the library, and skips a deck edited since', async () => {
    await writeDeckLibraryQuietly(library(deck('One'), deck('Other', { id: 'd2' })), database);
    await settle();
    await writeDeckLibraryQuietly(library(deck('Two'), deck('Other', { id: 'd2' })), database);
    await settle();
    const edit = (await entriesOf()).at(-1)!;
    await writeDeckLibraryQuietly(library(deck('Three'), deck('Other', { id: 'd2' })), database);
    await settle();
    const result = await undoEntries([edit], {}, database);
    expect(result.conflicts).toHaveLength(1);
    const names = JSON.parse((await database.deckLibrary.get('library'))!.json).customDecks.map(
      (d: { name: string }) => d.name,
    );
    expect(names).toEqual(['Three', 'Other']);
  });
});
