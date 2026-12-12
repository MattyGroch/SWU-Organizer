import type { SetKey } from '~/domain/types';

import { notifyInventoryChanged } from './changes';
import { db, printingId, type SwuDatabase } from './db';
import { labelled } from './changeLog';

/**
 * Marks every copy of one printing as kept out of decks, or allowed again. A build never
 * pulls a kept-out printing, and a better printing never displaces it from the pocket.
 * Copies already in a deck stay there, and counts and homes do not change.
 *
 * Returns false, changing nothing, when the printing isn't owned, or is already as asked.
 * Prestige Serialized needs no flag: it is always display-only.
 */
async function setKeepOutImpl(
  setKey: SetKey,
  num: string,
  keepOut: boolean,
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<boolean> {
  const changed = await database.transaction('rw', database.owned, async () => {
    const row = await database.owned.get(printingId(setKey, num));
    if (!row || row.count <= 0 || Boolean(row.keepOut) === keepOut) return false;
    const { keepOut: _was, ...rest } = row;
    await database.owned.put({
      ...rest,
      ...(keepOut && { keepOut: true as const }),
      updatedAt: now,
    });
    return true;
  });
  if (changed) notifyInventoryChanged(setKey);
  return changed;
}

// Writes made by these are logged under their label (see `changeLog.ts`).
export const setKeepOut = labelled('Keep out of decks', setKeepOutImpl);
