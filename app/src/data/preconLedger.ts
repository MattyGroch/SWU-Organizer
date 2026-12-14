import { cardKey, heldByHome } from '~/domain/deckBuild';
import type { PreconCatalogEntry } from '~/domain/precons';
import { planPreconTick, planPreconUntick, type FirstPrinting } from '~/domain/preconLedger';
import type { SetKey } from '~/domain/types';

import { labelled } from './changeLog';
import { notifyDeckLibraryChanged, notifyInventoryChanged } from './changes';
import { readDeckLibrary, writeDeckLibraryQuietly } from './deckLibrary';
import { db, emptyOwnedRow, printingId, type SwuDatabase } from './db';

/** What a tick or un-tick did, or why it did nothing. */
export type PreconChange = { done: string[]; refused: { label: string; reason: string }[] };

const bumped = <T extends { count: number }>(row: T, by: number, now: number) => ({
  ...row,
  count: row.count + by,
  updatedAt: now,
});

/**
 * Marks precons owned (bought): each becomes a real built deck and its whole list is added
 * to the inventory as Normal copies, so the ledger counts them. One transaction across the
 * inventory and the deck library. A precon that is already owned is left alone.
 */
async function tickPreconsImpl(
  entries: readonly PreconCatalogEntry[],
  firstPrinting: FirstPrinting,
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<PreconChange> {
  const result: PreconChange = { done: [], refused: [] };
  const touched = new Set<SetKey>();
  await database.transaction('rw', database.owned, database.deckLibrary, async () => {
    let library = await readDeckLibrary(database);
    for (const entry of entries) {
      if ((library.preconOwnership[entry.key] ?? 0) > 0) continue;
      const tick = planPreconTick(library, entry, firstPrinting, new Date(now).toISOString());
      if (tick.unresolved.length > 0) {
        result.refused.push({
          label: entry.label,
          reason: `${tick.unresolved.length} cards aren't in the catalog yet.`,
        });
        continue;
      }
      for (const add of tick.ownedAdds) {
        const id = printingId(add.setKey, add.num);
        const row =
          (await database.owned.get(id)) ??
          emptyOwnedRow(add.setKey, add.base, { num: add.num, variant: 'normal' });
        await database.owned.put(bumped(row, add.count, now));
        touched.add(add.setKey);
      }
      library = tick.library;
      result.done.push(entry.label);
    }
    await writeDeckLibraryQuietly(library, database, now);
  });
  notifyDeckLibraryChanged();
  for (const setKey of touched) notifyInventoryChanged(setKey);
  return result;
}

/**
 * Marks precons not owned. A precon in the ledger must be complete first; its own copies
 * then leave the inventory with its deck. Nothing is changed for one that must stay.
 */
async function untickPreconsImpl(
  entries: readonly PreconCatalogEntry[],
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<PreconChange> {
  const result: PreconChange = { done: [], refused: [] };
  const touched = new Set<SetKey>();
  await database.transaction('rw', database.owned, database.deckLibrary, async () => {
    let library = await readDeckLibrary(database);
    for (const entry of entries) {
      if ((library.preconOwnership[entry.key] ?? 0) <= 0) continue;
      const plan = planPreconUntick(library, entry);
      if (!plan.ok) {
        result.refused.push({ label: entry.label, reason: plan.reason });
        continue;
      }
      // Take each card's copies out of rows that can spare them, first printing first, and
      // never below what other decks still hold.
      const stillHeld = heldByHome(plan.library);
      const writes = [];
      let short = false;
      for (const removal of plan.removals) {
        const rows = (
          await database.owned.where({ setKey: removal.setKey, base: removal.base }).toArray()
        )
          .filter((row) => row.variant === 'normal')
          .sort(
            (a, b) =>
              Number(b.num === String(removal.base)) - Number(a.num === String(removal.base)),
          );
        const part = (row: (typeof rows)[number]) =>
          row.count - Math.min(row.bulk ?? 0, row.count) - Math.min(row.unhoused ?? 0, row.count);
        const others = stillHeld.get(cardKey(removal.setKey, removal.base))?.binder.normal ?? 0;
        let left = removal.count;
        let allowed = Math.max(0, rows.reduce((n, row) => n + part(row), 0) - others);
        for (const row of rows) {
          const take = Math.min(left, allowed, Math.max(0, part(row)));
          if (take <= 0) continue;
          writes.push(bumped(row, -take, now));
          left -= take;
          allowed -= take;
        }
        if (left > 0) short = true;
      }
      if (short) {
        result.refused.push({
          label: entry.label,
          reason: "Some of its cards aren't in your inventory any more, so it can't be removed.",
        });
        continue;
      }
      for (const row of writes) {
        if (row.count > 0) await database.owned.put(row);
        else await database.owned.delete(row.id);
        touched.add(row.setKey);
      }
      library = plan.library;
      result.done.push(entry.label);
    }
    await writeDeckLibraryQuietly(library, database, now);
  });
  notifyDeckLibraryChanged();
  for (const setKey of touched) notifyInventoryChanged(setKey);
  return result;
}

export const tickPrecons = labelled('Precon added', tickPreconsImpl);
export const untickPrecons = labelled('Precon removed', untickPreconsImpl);
