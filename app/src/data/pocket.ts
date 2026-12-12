import type { Printing, VariantSlug } from '~/domain/catalog';
import {
  indexOwnership,
  ownedFor,
  pocketCounts,
  pocketRoom,
  type PocketRoom,
  type VariantCounts,
} from '~/domain/ownership';
import type { SetKey } from '~/domain/types';

import { notifyInventoryChanged } from './changes';
import {
  db,
  emptyOwnedRow,
  printingId,
  withCount,
  type OwnedPrinting,
  type SwuDatabase,
} from './db';
import { heldFromBinder, readLibrary } from './spill';

/**
 * Edits made from the binder and list: they change a card's binder pocket and nothing
 * else. A pocket holds at most its playset, so there are no spares here — a copy that does
 * not fit goes in through Intake or the Bulk page. The one exception is a better printing
 * than the pocket's weakest copy: it goes in, and that copy moves to the bulk box.
 */

/** A card's rows as they were before an edit, so it can be undone. */
export type CardSnapshot = { setKey: SetKey; base: number; rows: OwnedPrinting[] };

export async function readPocket(database: SwuDatabase, setKey: SetKey, base: number) {
  const rows = await database.owned.where({ setKey, base }).toArray();
  const held = heldFromBinder(await readLibrary(database), setKey, base);
  const counts = ownedFor(indexOwnership(rows), base);
  const pocket = pocketCounts(counts, { binder: held, bulk: {} });
  // Kept-out copies in the pocket (never displaced by a better printing), within what is there.
  const fixed: VariantCounts = {};
  for (const [variant, n] of Object.entries(counts.keptOut?.binder ?? {}) as Array<
    [VariantSlug, number]
  >) {
    const here = Math.min(n, pocket.byVariant[variant] ?? 0);
    if (here > 0) fixed[variant] = here;
  }
  return { rows, pocket: pocket.byVariant, fixed };
}

export type PocketAdd = PocketRoom & { before: CardSnapshot };

/**
 * Adds one copy of `printing` to the pocket if it fits. When the pocket is full and the copy
 * beats its weakest, that weakest copy moves to the bulk box (`upgrade`); when it doesn't,
 * nothing changes (`full`).
 */
export async function addToPocket(
  setKey: SetKey,
  base: number,
  printing: Printing,
  quota: number,
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<PocketAdd> {
  const result = await database.transaction(
    'rw',
    database.owned,
    database.deckLibrary,
    async () => {
      const { rows, pocket, fixed } = await readPocket(database, setKey, base);
      const room = pocketRoom(pocket, quota, printing.variant, fixed);
      const before = { setKey, base, rows };
      if (room.kind === 'full') return { ...room, before };

      const id = printingId(setKey, printing.num);
      const existing = rows.find((row) => row.id === id);
      const changed = [
        withCount(
          existing ?? emptyOwnedRow(setKey, base, printing),
          (existing?.count ?? 0) + 1,
          now,
        ),
      ];
      if (room.kind === 'upgrade') {
        // The copy pushed out is one that is in the binder (a promo's other number may not be).
        const inBinder = (row: OwnedPrinting) =>
          row.count - Math.min(row.bulk ?? 0, row.count) - Math.min(row.unhoused ?? 0, row.count);
        const bumped = (rows.find(
          (row) => row.variant === room.replaces && !row.keepOut && inBinder(row) > 0,
        ) ?? rows.find((row) => row.variant === room.replaces && !row.keepOut))!;
        changed.push({ ...bumped, bulk: (bumped.bulk ?? 0) + 1, updatedAt: now });
      }
      await database.owned.bulkPut(changed);
      return { ...room, before };
    },
  );

  if (result.kind !== 'full') notifyInventoryChanged(setKey);
  return result;
}

/** Adds one copy of `printing` straight to the bulk box, leaving the pocket as it is. */
export async function addToBulk(
  setKey: SetKey,
  base: number,
  printing: Printing,
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<void> {
  await database.transaction('rw', database.owned, async () => {
    const existing = await database.owned.get(printingId(setKey, printing.num));
    const row = existing ?? emptyOwnedRow(setKey, base, printing);
    const bulk = Math.min(row.bulk ?? 0, row.count) + 1;
    await database.owned.put({ ...row, count: row.count + 1, bulk, updatedAt: now });
  });
  notifyInventoryChanged(setKey);
}

/**
 * Tops the pocket up to its playset with `printing`, never reducing anything. Returns how
 * many copies went in.
 */
export async function fillPocket(
  setKey: SetKey,
  base: number,
  printing: Printing,
  quota: number,
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<number> {
  const added = await database.transaction('rw', database.owned, database.deckLibrary, async () => {
    const { rows, pocket } = await readPocket(database, setKey, base);
    const room = quota - Object.values(pocket).reduce((sum, n) => sum + (n ?? 0), 0);
    if (room <= 0) return 0;
    const existing = rows.find((row) => row.id === printingId(setKey, printing.num));
    await database.owned.put(
      withCount(
        existing ?? emptyOwnedRow(setKey, base, printing),
        (existing?.count ?? 0) + room,
        now,
      ),
    );
    return room;
  });

  if (added) notifyInventoryChanged(setKey);
  return added;
}

/** Puts a card's rows back exactly as a snapshot recorded them. */
export async function restoreCard(
  { setKey, base, rows }: CardSnapshot,
  database: SwuDatabase = db,
): Promise<void> {
  await database.transaction('rw', database.owned, async () => {
    await database.owned.where({ setKey, base }).delete();
    if (rows.length) await database.owned.bulkPut(rows);
  });
  notifyInventoryChanged(setKey);
}
