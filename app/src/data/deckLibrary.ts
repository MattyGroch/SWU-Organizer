import { applyDeckEdit, applyDeconstruct, editReturns, type DeckEdit } from '~/domain/deckBuild';
import {
  parseDeckLibrary,
  withoutPrecons,
  withPrecons,
  type DeckLibrary,
  type SavedDeck,
} from '~/domain/decks';
import type { PreconCatalogEntry } from '~/domain/precons';

import { notifyDeckLibraryChanged, notifyInventoryChanged } from './changes';
import { db, type SwuDatabase } from './db';
import { spillCards, type QuotaOf } from './spill';
import { labelled } from './changeLog';

/**
 * The deck library is stored as one record rather than a row per deck.
 *
 * It is small, always read and written whole, and syncs as a single versioned blob — so
 * splitting it into rows would buy nothing and make conflict resolution harder.
 */

const LIBRARY_ID = 'library' as const;

export async function readDeckLibrary(database: SwuDatabase = db): Promise<DeckLibrary> {
  const row = await database.deckLibrary.get(LIBRARY_ID);
  // `parseDeckLibrary` takes the raw JSON text and already tolerates malformed input.
  return parseDeckLibrary(row?.json ?? null);
}

export async function writeDeckLibrary(
  library: DeckLibrary,
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<void> {
  await database.deckLibrary.put({
    id: LIBRARY_ID,
    json: JSON.stringify(library),
    updatedAt: now,
  });
  notifyDeckLibraryChanged();
}

/** Writes without announcing a local change — used when applying a server value. */
export async function writeDeckLibraryQuietly(
  library: DeckLibrary,
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<void> {
  await database.deckLibrary.put({
    id: LIBRARY_ID,
    json: JSON.stringify(library),
    updatedAt: now,
  });
}

export async function updateDeckLibrary(
  update: (current: DeckLibrary) => DeckLibrary,
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<DeckLibrary> {
  const next = update(await readDeckLibrary(database));
  await writeDeckLibrary(next, database, now);
  return next;
}

/**
 * Takes a built deck apart: every copy goes back where it came from, the binder or the
 * bulk box. A pocket that filled up while its copies were out keeps only its best playset;
 * the weakest extras go to the bulk box. Returns how many copies that sent to bulk.
 */
async function deconstructDeckImpl(
  deckId: string,
  quotaOf: QuotaOf,
  database: SwuDatabase = db,
  now = Date.now(),
  precons: PreconCatalogEntry[] = [],
): Promise<number> {
  let cards: Array<{ setKey: string; base: number }> = [];
  let moved = 0;
  await database.transaction('rw', database.owned, database.deckLibrary, async () => {
    // Seen with its owned precons, which take back any card they are missing first.
    const library = withPrecons(await readDeckLibrary(database), precons);
    const deck = library.customDecks.find((d) => d.id === deckId);
    if (!deck) return;
    cards = deck.pulledCards.map((ref) => ({ setKey: ref.setKey, base: ref.baseNumber }));
    const next = applyDeconstruct(library, deckId, new Date(now).toISOString());
    await writeDeckLibraryQuietly(withoutPrecons(next), database, now);
    moved = await spillCards(database, cards, quotaOf, now);
  });
  notifyDeckLibraryChanged();
  if (moved)
    for (const setKey of new Set(cards.map((c) => c.setKey))) notifyInventoryChanged(setKey);
  return moved;
}

/**
 * Saves a deck's edited list. On a built deck, copies the list no longer holds go back
 * where they came from, and a pocket that filled up meanwhile spills its weakest extras to
 * the bulk box, as on a deconstruct. Returns how many copies that sent to bulk.
 */
async function editDeckImpl(
  deckId: string,
  edit: DeckEdit,
  quotaOf: QuotaOf,
  database: SwuDatabase = db,
  now = Date.now(),
  precons: PreconCatalogEntry[] = [],
): Promise<number> {
  let cards: Array<{ setKey: string; base: number }> = [];
  let moved = 0;
  await database.transaction('rw', database.owned, database.deckLibrary, async () => {
    const library = withPrecons(await readDeckLibrary(database), precons);
    if (!library.customDecks.some((d) => d.id === deckId)) return;
    cards = editReturns(library, deckId, edit.contents).map((ref) => ({
      setKey: ref.setKey,
      base: ref.baseNumber,
    }));
    const next = applyDeckEdit(library, deckId, edit, new Date(now).toISOString());
    await writeDeckLibraryQuietly(withoutPrecons(next), database, now);
    moved = await spillCards(database, cards, quotaOf, now);
  });
  notifyDeckLibraryChanged();
  if (moved)
    for (const setKey of new Set(cards.map((c) => c.setKey))) notifyInventoryChanged(setKey);
  return moved;
}

/** Saves a deck made in the builder, with the list the editor gave it. */
async function addNewDeckImpl(
  deck: SavedDeck,
  edit: DeckEdit,
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<void> {
  const { secondLeader: _none, ...rest } = deck;
  const { leader, secondLeader, base, mainDeck, sideboard } = edit.contents;
  const saved: SavedDeck = {
    ...rest,
    leader,
    ...(secondLeader && { secondLeader }),
    base,
    mainDeck,
    sideboard,
    format: edit.format,
    name: edit.name.trim() || deck.name,
    sourceText: edit.sourceText,
    updatedAt: new Date(now).toISOString(),
  };
  await updateDeckLibrary(
    (current) =>
      current.customDecks.some((d) => d.id === deck.id)
        ? current
        : { ...current, customDecks: [...current.customDecks, saved] },
    database,
    now,
  );
}

// Writes made by these are logged under their label (see `changeLog.ts`).
export const deconstructDeck = labelled('Deck taken apart', deconstructDeckImpl);
export const editDeck = labelled('Deck edited', editDeckImpl);
export const addNewDeck = labelled('Deck added', addNewDeckImpl);
