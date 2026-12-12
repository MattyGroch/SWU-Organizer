import type { Printing } from '~/domain/catalog';
import type { SetKey } from '~/domain/types';

import { notifyInventoryChanged } from './changes';
import { db, emptyOwnedRow, withCount, printingId, type SwuDatabase } from './db';
import type { CardSnapshot } from './pocket';
import { labelled } from './changeLog';

/**
 * Records copies a built deck holds that the collection had no record of owning: the
 * printing's count goes up by `count`, and nothing else changes. The deck keeps holding
 * them, so they aren't in the binder or the bulk box, and when the deck is taken apart they
 * go home by the usual rules. Returns the card's rows as they were, so it can be undone.
 */
async function addDeckCopiesImpl(
  setKey: SetKey,
  base: number,
  printing: Printing,
  count: number,
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<CardSnapshot> {
  const before = await database.transaction('rw', database.owned, async () => {
    const rows = await database.owned.where({ setKey, base }).toArray();
    const existing = rows.find((row) => row.id === printingId(setKey, printing.num));
    await database.owned.put(
      withCount(
        existing ?? emptyOwnedRow(setKey, base, printing),
        (existing?.count ?? 0) + count,
        now,
      ),
    );
    return rows;
  });
  notifyInventoryChanged(setKey);
  return { setKey, base, rows: before };
}

// Writes made by these are logged under their label (see `changeLog.ts`).
export const addDeckCopies = labelled('Added deck copies', addDeckCopiesImpl);
