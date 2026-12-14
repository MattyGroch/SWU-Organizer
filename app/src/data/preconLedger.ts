import { cardKey, heldByHome } from '~/domain/deckBuild';
import type { PreconCatalogEntry } from '~/domain/precons';
import {
  planPreconBackfill,
  planPreconTick,
  planPreconUntick,
  preconsToBackfill,
  type FirstPrinting,
} from '~/domain/preconLedger';
import type { SetKey } from '~/domain/types';

import { labelled } from './changeLog';
import { notifyDeckLibraryChanged, notifyInventoryChanged } from './changes';
import { readDeckLibrary, writeDeckLibraryQuietly } from './deckLibrary';
import { db, emptyOwnedRow, printingId, type SwuDatabase } from './db';
import { takeRestorePoint } from './restorePoints';

/** What a tick or un-tick did, or why it did nothing. */
export type PreconChange = { done: string[]; refused: { label: string; reason: string }[] };

/** "1 card is" or "3 cards are". */
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? ' is' : 's are'}`;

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
          reason: `${count(tick.unresolved.length, 'card')} not in the catalog yet.`,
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

/** What the one-time move did, or why it did nothing. */
export type PreconBackfillResult =
  { ok: true; precons: number; cards: number } | { ok: false; reason: string };

/**
 * The one-time move (#305): every owned precon still counted the old way becomes real
 * inventory, with copies lent to other decks carried over. A restore point is saved first.
 * One transaction across the inventory and the deck library; run again, it finds nothing
 * left to do. Nothing is written if any card can't be placed.
 */
async function backfillPreconsImpl(
  catalog: readonly PreconCatalogEntry[],
  firstPrinting: FirstPrinting,
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<PreconBackfillResult> {
  const touched = new Set<SetKey>();
  let outcome: PreconBackfillResult = { ok: true, precons: 0, cards: 0 };
  // Before anything is written, so the move can be put back from Restore points.
  if (preconsToBackfill(await readDeckLibrary(database), catalog).length > 0) {
    await takeRestorePoint('Before adding precon cards to the inventory', 'auto', database, now);
  }
  await database.transaction('rw', database.owned, database.deckLibrary, async () => {
    const stored = await readDeckLibrary(database);
    const entries = preconsToBackfill(stored, catalog);
    if (entries.length === 0) return;
    const plan = planPreconBackfill(stored, entries, firstPrinting, new Date(now).toISOString());
    if (plan.unresolved.length > 0) {
      outcome = {
        ok: false,
        reason: `${count(plan.unresolved.length, 'card')} not in the catalog yet, so nothing was changed.`,
      };
      return;
    }
    for (const add of plan.ownedAdds) {
      const id = printingId(add.setKey, add.num);
      const row =
        (await database.owned.get(id)) ??
        emptyOwnedRow(add.setKey, add.base, { num: add.num, variant: 'normal' });
      await database.owned.put(bumped(row, add.count, now));
      touched.add(add.setKey);
    }
    await writeDeckLibraryQuietly(plan.library, database, now);
    outcome = {
      ok: true,
      precons: plan.precons.length,
      cards: plan.ownedAdds.reduce((n, add) => n + add.count, 0),
    };
  });
  notifyDeckLibraryChanged();
  for (const setKey of touched) notifyInventoryChanged(setKey);
  return outcome;
}

export const backfillPrecons = labelled('Precon cards added', backfillPreconsImpl);
