import { deriveLedger, type OwnedForLedger } from '~/domain/ledgerDerive';

import { notifyLedgerRebuilt } from './changes';
import { db, type LedgerRecord, type SwuDatabase } from './db';
import { readLibrary } from './spill';

/**
 * The stored ledger (docs/ledger-v3.md), for now a derived copy.
 *
 * It is rebuilt from `owned` and the deck library, never edited on its own, so it cannot
 * drift: a rebuild replaces every row. That also makes the "migration" nothing more than
 * the first rebuild, safe to run any number of times.
 */

export type RebuildResult = { rows: number; unverified: number };

export function toRecords(
  rows: readonly OwnedForLedger[],
  library: Parameters<typeof deriveLedger>[1],
  now: number,
): LedgerRecord[] {
  const { entries, unverified } = deriveLedger(rows, library);
  return [
    ...entries.map((e): LedgerRecord => ({
      id: `${e.setKey}:${e.num}@${e.home}`,
      setKey: e.setKey,
      base: e.base,
      num: e.num,
      variant: e.variant,
      home: e.home,
      count: e.count,
      updatedAt: now,
    })),
    ...unverified.map((u): LedgerRecord => ({
      id: `${u.setKey}:${u.base}:${u.variant}!@${u.home}`,
      setKey: u.setKey,
      base: u.base,
      num: '',
      variant: u.variant,
      home: u.home,
      count: u.count,
      unverified: true,
      deckId: u.deckId,
      updatedAt: now,
    })),
  ];
}

/** Replaces the ledger with what the collection and decks say now, in one transaction. */
export async function rebuildLedger(
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<RebuildResult> {
  const result = await rebuildInTransaction(database, now);
  notifyLedgerRebuilt();
  return result;
}

async function rebuildInTransaction(database: SwuDatabase, now: number): Promise<RebuildResult> {
  return database.transaction(
    'rw',
    database.owned,
    database.deckLibrary,
    database.ledger,
    async () => {
      const [rows, library] = await Promise.all([database.owned.toArray(), readLibrary(database)]);
      const records = toRecords(rows, library, now);
      await database.ledger.clear();
      if (records.length) await database.ledger.bulkPut(records);
      return { rows: records.length, unverified: records.filter((r) => r.unverified).length };
    },
  );
}

/** How long changes must pause before the ledger is rebuilt. */
const REBUILD_DELAY_MS = 600;

/**
 * Keeps the ledger current: rebuilds it at start-up and again shortly after any write to
 * the collection or the deck library, however it got there, including a copy pulled from
 * the server (which is applied silently, so it is caught at the table, not by a
 * notification). Table hooks only set a timer; they read nothing, so a pack-opening burst
 * costs one rebuild.
 */
export function startLedger(database: SwuDatabase = db, delay = REBUILD_DELAY_MS): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  const run = () => {
    timer = undefined;
    if (stopped) return;
    rebuildLedger(database).catch((error: unknown) => {
      // The ledger is derived: a failed rebuild leaves the last good one, and the next
      // write tries again.
      console.warn('Ledger rebuild failed', error);
    });
  };
  const schedule = () => {
    if (stopped) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(run, delay);
  };

  const hooks = [database.owned, database.deckLibrary].flatMap((table) => {
    const creating = () => void schedule();
    const updating = () => void schedule();
    const deleting = () => void schedule();
    table.hook('creating', creating);
    table.hook('updating', updating);
    table.hook('deleting', deleting);
    return [
      () => {
        table.hook('creating').unsubscribe(creating);
        table.hook('updating').unsubscribe(updating);
        table.hook('deleting').unsubscribe(deleting);
      },
    ];
  });

  schedule();

  return () => {
    stopped = true;
    if (timer !== undefined) clearTimeout(timer);
    hooks.forEach((off) => off());
  };
}
