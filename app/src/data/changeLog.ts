import type { Transaction } from 'dexie';

import {
  diffLibraries,
  entriesToPrune,
  ownedSnap,
  sameOwned,
  type ChangeEntry,
  type OwnedSnap,
} from '~/domain/changeLog';

import { db, type SwuDatabase } from './db';

/**
 * The change log: what changed in the collection and the decks, when, and what caused it.
 *
 * It listens at the database, not in each feature, so no write path can be missed: sync
 * merges, imports and bulk edits are all seen the same way. Within one transaction a row's
 * first and last values are compared, so a delete followed by a re-put of the same row
 * (how sync applies a set) logs nothing, and only rows that really differ are recorded.
 *
 * It is local to this device and never synced. A failure to log is swallowed: the log must
 * never stop the edit it is describing.
 */

type RowChange = { before: unknown; after: unknown };
type Pending = {
  source: string;
  groupId: string;
  owned: Map<string, RowChange>;
  library: { before: string | null; after: string | null } | null;
};

let current: { source: string; groupId: string } | null = null;

/** Runs `fn` with its writes logged under `source` as one group. The outermost label wins. */
export async function withAction<T>(source: string, fn: () => Promise<T>): Promise<T> {
  if (current) return fn();
  current = { source, groupId: crypto.randomUUID() };
  try {
    return await fn();
  } finally {
    current = null;
  }
}

/** `fn`, with everything it writes logged under `source`. */
export function labelled<A extends unknown[], R>(
  source: string,
  fn: (...args: A) => Promise<R>,
): (...args: A) => Promise<R> {
  return (...args) => withAction(source, () => fn(...args));
}

const DEFAULT_SOURCE = 'Edit';

/** Starts logging writes to `database`; returns a function that stops it. */
export function installChangeLog(database: SwuDatabase = db): () => void {
  const pending = new WeakMap<Transaction, Pending>();

  const forTransaction = (trans: Transaction): Pending => {
    let p = pending.get(trans);
    if (!p) {
      p = {
        source: current?.source ?? DEFAULT_SOURCE,
        groupId: current?.groupId ?? crypto.randomUUID(),
        owned: new Map(),
        library: null,
      };
      pending.set(trans, p);
      const mine = p;
      trans.on('complete', () => void flush(database, mine));
    }
    return p;
  };

  const noteOwned = (trans: Transaction, key: string, before: unknown, after: unknown) => {
    const p = forTransaction(trans);
    const seen = p.owned.get(key);
    p.owned.set(key, { before: seen ? seen.before : before, after });
  };
  const noteLibrary = (trans: Transaction, before: string | null, after: string | null) => {
    const p = forTransaction(trans);
    p.library = { before: p.library ? p.library.before : before, after };
  };

  const ownedCreate = (key: unknown, obj: unknown, trans: Transaction) => {
    noteOwned(trans, String(key), null, obj);
  };
  const ownedUpdate = (mods: object, key: unknown, obj: unknown, trans: Transaction) => {
    noteOwned(trans, String(key), obj, { ...(obj as object), ...mods });
  };
  const ownedDelete = (key: unknown, obj: unknown, trans: Transaction) => {
    noteOwned(trans, String(key), obj, null);
  };
  const jsonOf = (obj: unknown) => (obj as { json?: string } | undefined)?.json ?? null;
  const libCreate = (_key: unknown, obj: unknown, trans: Transaction) =>
    noteLibrary(trans, null, jsonOf(obj));
  const libUpdate = (mods: object, _key: unknown, obj: unknown, trans: Transaction) =>
    noteLibrary(trans, jsonOf(obj), jsonOf({ ...(obj as object), ...mods }));
  const libDelete = (_key: unknown, obj: unknown, trans: Transaction) =>
    noteLibrary(trans, jsonOf(obj), null);

  database.owned.hook('creating', ownedCreate as never);
  database.owned.hook('updating', ownedUpdate as never);
  database.owned.hook('deleting', ownedDelete as never);
  database.deckLibrary.hook('creating', libCreate as never);
  database.deckLibrary.hook('updating', libUpdate as never);
  database.deckLibrary.hook('deleting', libDelete as never);

  return () => {
    database.owned.hook('creating').unsubscribe(ownedCreate as never);
    database.owned.hook('updating').unsubscribe(ownedUpdate as never);
    database.owned.hook('deleting').unsubscribe(ownedDelete as never);
    database.deckLibrary.hook('creating').unsubscribe(libCreate as never);
    database.deckLibrary.hook('updating').unsubscribe(libUpdate as never);
    database.deckLibrary.hook('deleting').unsubscribe(libDelete as never);
  };
}

const asSnap = (value: unknown): OwnedSnap | null => {
  if (!value) return null;
  const snap = ownedSnap(value as OwnedSnap);
  // A row at zero copies is the same as no row.
  return snap.count > 0 ? snap : null;
};

async function flush(database: SwuDatabase, p: Pending): Promise<void> {
  try {
    const at = Date.now();
    const entries: ChangeEntry[] = [];
    const base = { at, groupId: p.groupId, source: p.source };
    for (const [key, { before, after }] of p.owned) {
      const b = asSnap(before);
      const a = asSnap(after);
      if (sameOwned(b, a)) continue;
      entries.push({
        ...base,
        id: crypto.randomUUID(),
        area: 'inventory',
        key,
        before: b,
        after: a,
      });
    }
    if (p.library) {
      for (const change of diffLibraries(p.library.before, p.library.after)) {
        entries.push({
          ...base,
          id: crypto.randomUUID(),
          area: 'decks',
          key: change.id,
          before: change.before,
          after: change.after,
        });
      }
    }
    if (entries.length) await database.changeLog.bulkAdd(entries);
  } catch {
    // Logging is best effort.
  }
}

/** The newest entries first, up to `limit`. */
export async function listChanges(
  limit = 5000,
  database: SwuDatabase = db,
): Promise<ChangeEntry[]> {
  return (await database.changeLog.orderBy('at').reverse().limit(limit).toArray()) as ChangeEntry[];
}

/** Deletes entries older than 90 days, and the oldest beyond 20,000. */
export async function pruneChangeLog(database: SwuDatabase = db, now = Date.now()): Promise<void> {
  try {
    const all = await database.changeLog.toCollection().primaryKeys();
    if (
      all.length < 1000 &&
      !(await database.changeLog
        .where('at')
        .below(now - 90 * 86_400_000)
        .count())
    ) {
      return;
    }
    const rows = (await database.changeLog.toArray()).map((e) => ({ id: e.id, at: e.at }));
    const doomed = entriesToPrune(rows, now);
    if (doomed.length) await database.changeLog.bulkDelete(doomed);
  } catch {
    // Best effort.
  }
}
