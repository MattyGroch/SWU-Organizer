import {
  ownedSnap,
  sameDeck,
  sameOwned,
  type ChangeEntry,
  type OwnedSnap,
} from '~/domain/changeLog';
import { parseDeckLibrary, type DeckLibrary, type SavedDeck } from '~/domain/decks';
import type { SetKey } from '~/domain/types';

import { withAction } from './changeLog';
import { notifyDeckLibraryChanged, notifyInventoryChanged } from './changes';
import { db, type OwnedPrinting, type SwuDatabase } from './db';
import { takeRestorePoint } from './restorePoints';

export type UndoResult = {
  /** Changes put back. */
  undone: number;
  /** Changes left alone because the card or deck has changed again since. */
  conflicts: ChangeEntry[];
  /** Changes that had already been undone. */
  alreadyUndone: number;
};

/**
 * Puts back what logged changes changed: each row or deck returns to its value before the
 * change. A change is only undone while the card or deck still has the value the change
 * left it with; if it has been edited again since, it is reported as a conflict and left
 * alone, unless `force` says to set it back anyway.
 *
 * `entries` are given oldest first and are undone newest first, so a card changed twice in
 * one action steps back through both. It is an ordinary edit: it syncs like any other,
 * shows in the log as "Undo", and a restore point is taken first.
 */
export async function undoEntries(
  entries: readonly ChangeEntry[],
  { force = false }: { force?: boolean } = {},
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<UndoResult> {
  const result: UndoResult = { undone: 0, conflicts: [], alreadyUndone: 0 };
  if (entries.length === 0) return result;
  await takeRestorePoint('Before undoing changes', 'auto', database, now);

  const sets = new Set<SetKey>();
  let decksChanged = false;

  await withAction('Undo', () =>
    database.transaction(
      'rw',
      database.owned,
      database.deckLibrary,
      database.changeLog,
      async () => {
        let library: DeckLibrary | null = null;
        let libraryDirty = false;

        for (const entry of [...entries].reverse()) {
          const stored = await database.changeLog.get(entry.id);
          if (!stored) continue;
          if (stored.undone) {
            result.alreadyUndone += 1;
            continue;
          }

          if (entry.area === 'inventory') {
            const row = await database.owned.get(entry.key);
            const current = row && row.count > 0 ? ownedSnap(row) : null;
            if (!force && !sameOwned(current, entry.after as OwnedSnap | null)) {
              result.conflicts.push(entry);
              continue;
            }
            const before = entry.before as OwnedSnap | null;
            if (before) await database.owned.put({ ...before, updatedAt: now } as OwnedPrinting);
            else await database.owned.delete(entry.key);
            sets.add((before ?? (entry.after as OwnedSnap)).setKey);
          } else {
            const lib: DeckLibrary =
              library ??
              parseDeckLibrary((await database.deckLibrary.get('library'))?.json ?? null);
            const current = lib.customDecks.find((d) => d.id === entry.key) ?? null;
            if (!force && !sameDeck(current, entry.after as SavedDeck | null)) {
              library = lib;
              result.conflicts.push(entry);
              continue;
            }
            const before = entry.before as SavedDeck | null;
            const rest = lib.customDecks.filter((d) => d.id !== entry.key);
            const customDecks: SavedDeck[] = !before
              ? rest
              : current
                ? lib.customDecks.map((d) => (d.id === entry.key ? before : d))
                : [...rest, before];
            library = { ...lib, customDecks };
            libraryDirty = true;
          }

          await database.changeLog.update(entry.id, { undone: now });
          result.undone += 1;
        }

        if (libraryDirty && library) {
          await database.deckLibrary.put({
            id: 'library',
            json: JSON.stringify(library),
            updatedAt: now,
          });
          decksChanged = true;
        }
      },
    ),
  );

  for (const setKey of sets) notifyInventoryChanged(setKey);
  if (decksChanged) notifyDeckLibraryChanged();
  return result;
}
