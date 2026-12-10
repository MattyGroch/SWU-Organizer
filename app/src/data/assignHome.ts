import type { Printing } from '~/domain/catalog';
import type { DeckCardRef } from '~/domain/deckContents';
import { adviseHome, type HomeAdvice, type Orphan } from '~/domain/ledger';
import { addVariants, type VariantCounts } from '~/domain/ownership';
import { parseDeckLibrary, type DeckLibrary } from '~/domain/decks';

import { notifyDeckLibraryChanged, notifyInventoryChanged } from './changes';
import {
  db,
  emptyOwnedRow,
  printingId,
  withCount,
  type OwnedPrinting,
  type SwuDatabase,
} from './db';
import { addToBulk } from './pocket';

/**
 * Giving a home to copies a built deck holds that the collection doesn't own.
 *
 * The copy is added to the collection (it was always real; the books were missing it) and
 * placed where it would have gone had it come in through Intake: the binder pocket if there
 * is room, bumping the pocket's weakest copy to the bulk box when this one is better, and the
 * bulk box otherwise. A bulk home is also recorded on the deck, so taking the deck apart
 * returns the copy to the box and not to a pocket that has no room.
 */

export type HomeChoice = 'recommended' | 'binder' | 'bulk';

export type AssignResult = {
  /** How many copies were given a home. */
  assigned: number;
  /** How many went to the binder, bulk box, or bumped another copy to bulk. */
  toBinder: number;
  toBulk: number;
  bumped: number;
  /** Everything it changed, as it was: hand to `undoAssign`. */
  before: AssignSnapshot;
};

export type AssignSnapshot = {
  setKey: Orphan['setKey'];
  base: number;
  rows: OwnedPrinting[];
  /** The deck library row's JSON before, or null when there was none. */
  libraryJson: string | null;
};

const LIBRARY_ID = 'library';

async function readLibrary(database: SwuDatabase): Promise<DeckLibrary> {
  return parseDeckLibrary((await database.deckLibrary.get(LIBRARY_ID))?.json ?? null);
}

/** The recommendation for the next copy of an orphan, from the data as it is now. */
export async function adviseOrphan(
  orphan: Orphan,
  quota: number,
  database: SwuDatabase = db,
): Promise<HomeAdvice> {
  const rows = await database.owned
    .where({ setKey: orphan.setKey, base: orphan.baseNumber })
    .toArray();
  return adviseHome(
    rows,
    await readLibrary(database),
    orphan.setKey,
    orphan.baseNumber,
    orphan.variant,
    quota,
  );
}

/** `library` with one copy of the orphan marked as coming from the bulk box, or null. */
function markFromBulk(library: DeckLibrary, orphan: Orphan, now: string): DeckLibrary | null {
  const deck = library.customDecks.find((d) => d.id === orphan.deckId);
  if (!deck) return null;
  let done = false;
  const pulledCards = deck.pulledCards.map((ref): DeckCardRef => {
    if (done || ref.setKey !== orphan.setKey || ref.baseNumber !== orphan.baseNumber) return ref;
    // A ref that never recorded its printings held Normal copies.
    const variants = ref.variants ?? { normal: ref.count };
    const free = (variants[orphan.variant] ?? 0) - (ref.fromBulk?.[orphan.variant] ?? 0);
    if (free <= 0) return ref;
    done = true;
    return {
      ...ref,
      variants,
      fromBulk: addVariants(ref.fromBulk ?? {}, { [orphan.variant]: 1 }),
    };
  });
  if (!done) return null;
  return {
    ...library,
    customDecks: library.customDecks.map((d) =>
      d.id === deck.id ? { ...d, pulledCards, updatedAt: now } : d,
    ),
  };
}

/**
 * Gives `orphan.count` copies a home, one at a time, each judged against the pocket as the
 * last one left it. `choice` is the recommendation, or a forced binder or bulk. A copy sent
 * to the binder that finds the pocket full goes to bulk instead, as at Intake.
 */
export async function assignOrphanHome(
  orphan: Orphan,
  printing: Printing,
  quota: number,
  choice: HomeChoice = 'recommended',
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<AssignResult> {
  const stamp = new Date(now).toISOString();
  const result = await database.transaction(
    'rw',
    database.owned,
    database.deckLibrary,
    async (): Promise<AssignResult> => {
      const rows = await database.owned
        .where({ setKey: orphan.setKey, base: orphan.baseNumber })
        .toArray();
      const libraryRow = await database.deckLibrary.get(LIBRARY_ID);
      const before: AssignSnapshot = {
        setKey: orphan.setKey,
        base: orphan.baseNumber,
        rows,
        libraryJson: libraryRow?.json ?? null,
      };
      const out: AssignResult = { assigned: 0, toBinder: 0, toBulk: 0, bumped: 0, before };

      // Copies given a binder home so far: out in the deck, but they count toward the pocket.
      let pending: VariantCounts = {};
      for (let i = 0; i < orphan.count; i++) {
        const library = await readLibrary(database);
        const current = await database.owned
          .where({ setKey: orphan.setKey, base: orphan.baseNumber })
          .toArray();
        const advice =
          choice === 'bulk'
            ? ({ kind: 'bulk' } as const)
            : adviseHome(
                current,
                library,
                orphan.setKey,
                orphan.baseNumber,
                orphan.variant,
                quota,
                pending,
              );

        if (advice.kind === 'bulk') {
          // The deck must be able to take the bulk mark, or nothing changes for this copy.
          const marked = markFromBulk(library, orphan, stamp);
          if (!marked) break;
          await addToBulk(orphan.setKey, orphan.baseNumber, printing, database, now);
          await database.deckLibrary.put({
            id: LIBRARY_ID,
            json: JSON.stringify(marked),
            updatedAt: now,
          });
          out.toBulk += 1;
        } else {
          const existing = current.find(
            (row) => row.id === printingId(orphan.setKey, printing.num),
          );
          const changed = [
            withCount(
              existing ?? emptyOwnedRow(orphan.setKey, orphan.baseNumber, printing),
              (existing?.count ?? 0) + 1,
              now,
            ),
          ];
          if (advice.kind === 'binder-bump') {
            const bumped = current.find((row) => row.variant === advice.replaces);
            if (bumped) {
              changed.push({ ...bumped, bulk: (bumped.bulk ?? 0) + 1, updatedAt: now });
              out.bumped += 1;
            }
          }
          await database.owned.bulkPut(changed);
          pending = addVariants(pending, { [orphan.variant]: 1 });
          out.toBinder += 1;
        }
        out.assigned += 1;
      }
      return out;
    },
  );

  if (result.assigned > 0) {
    notifyInventoryChanged(orphan.setKey);
    if (result.toBulk > 0) notifyDeckLibraryChanged();
  }
  return result;
}

/** Puts the card's rows and the deck library back exactly as `assignOrphanHome` found them. */
export async function undoAssign(
  { setKey, base, rows, libraryJson }: AssignSnapshot,
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<void> {
  await database.transaction('rw', database.owned, database.deckLibrary, async () => {
    await database.owned.where({ setKey, base }).delete();
    if (rows.length) await database.owned.bulkPut(rows);
    if (libraryJson === null) await database.deckLibrary.delete(LIBRARY_ID);
    else await database.deckLibrary.put({ id: LIBRARY_ID, json: libraryJson, updatedAt: now });
  });
  notifyInventoryChanged(setKey);
  notifyDeckLibraryChanged();
}
