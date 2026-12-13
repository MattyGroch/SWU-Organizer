import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';

import { db, type IntakeBatch, type IntakeLine, type LedgerRecord } from '~/data/db';
import { onDeckLibraryChanged, onInventoryChanged, onLedgerRebuilt } from '~/data/changes';
import { readDeckLibrary } from '~/data/deckLibrary';
import { findOrphans, orphanCount, type Orphan } from '~/domain/ledger';

export type BatchWithLines = IntakeBatch & { lines: IntakeLine[]; copies: number };

/** The queue, live: batches oldest first, each with its lines in order. */
export function useIntake(): { batches: BatchWithLines[]; loading: boolean } {
  const batches = useLiveQuery(() => db.intakeBatches.orderBy('createdAt').toArray(), []);
  const lines = useLiveQuery(() => db.intakeLines.toArray(), []);

  return useMemo(() => {
    if (!batches || !lines) return { batches: [], loading: true };
    const byBatch = new Map<string, IntakeLine[]>();
    for (const line of lines) {
      const list = byBatch.get(line.batchId) ?? [];
      list.push(line);
      byBatch.set(line.batchId, list);
    }
    return {
      loading: false,
      batches: batches.map((batch) => {
        const own = (byBatch.get(batch.id) ?? []).sort((a, b) => a.order - b.order);
        const copies = own.reduce((sum, l) => sum + l.count, 0);
        return { ...batch, lines: own, copies };
      }),
    };
  }, [batches, lines]);
}

/** Copies waiting in the queue — the badge on the nav link. */
export function useIntakeCount(): number {
  return (
    useLiveQuery(async () => {
      let total = 0;
      await db.intakeLines.each((line) => {
        total += line.count;
      });
      return total;
    }, []) ?? 0
  );
}

/** How long writes must pause before orphans are rescanned. */
const ORPHAN_SCAN_DELAY_MS = 250;

export async function loadOrphans(): Promise<Orphan[]> {
  const library = await readDeckLibrary();
  // Only the cards built decks hold can be orphaned, so read just those owned rows rather
  // than the whole collection.
  const held = new Map<string, [string, number]>();
  for (const deck of library.customDecks) {
    if (deck.precon || !deck.constructed) continue;
    for (const ref of deck.pulledCards) {
      held.set(`${ref.setKey}:${ref.baseNumber}`, [ref.setKey, ref.baseNumber]);
    }
  }
  if (held.size === 0) return NO_ORPHANS;
  const rows = await db.owned
    .where('[setKey+base]')
    .anyOf([...held.values()])
    .toArray();
  return findOrphans(rows, library);
}

/**
 * Copies a built deck holds that the collection doesn't own: they have no home to go back
 * to. Follows the data, so assigning or fixing one clears it.
 *
 * Every write to the deck library or the owned rows (this tab, another tab, a sync pull)
 * ticks a cheap signal, and the real scan runs once writes have paused. That keeps the
 * badge from competing with the page that made the change, and from rescanning on every
 * scanned card.
 */
export function useOrphans(): Orphan[] {
  const [orphans, setOrphans] = useState(NO_ORPHANS);
  // Reading the library row's stamp and the owned count makes Dexie re-run this on any
  // write to either table; returning the time guarantees a new value each time.
  const tick = useLiveQuery(async () => {
    await db.deckLibrary.get('library');
    await db.owned.count();
    return Date.now();
  }, []);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      void loadOrphans().then((found) => {
        if (!cancelled) setOrphans((prev) => (sameOrphans(prev, found) ? prev : found));
      });
    }, ORPHAN_SCAN_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [tick]);

  return orphans;
}

/**
 * Just the count, for the nav badge, without any database observer: the badge sits on every
 * page, so it must not add work to the writes other pages make. It rescans once local writes
 * pause, and again when the tab regains focus or becomes visible, which is when a sync pull
 * from another device would have landed. The Intake page itself stays live (`useOrphans`).
 */
export function useOrphanCount(): number {
  const [count, setCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scan = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        void loadOrphans().then((found) => {
          if (!cancelled) setCount(orphanCount(found));
        });
      }, ORPHAN_SCAN_DELAY_MS);
    };
    scan();
    const stops = [onInventoryChanged(scan), onDeckLibraryChanged(scan)];
    const onVisible = () => {
      if (document.visibilityState === 'visible') scan();
    };
    window.addEventListener('focus', scan);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      for (const stop of stops) stop();
      window.removeEventListener('focus', scan);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  return count;
}

const sameOrphans = (a: Orphan[], b: Orphan[]) => JSON.stringify(a) === JSON.stringify(b);

const NO_ORPHANS: Orphan[] = [];

/** One printing's unhoused copies, as the ledger holds them. */
export type UnhousedRow = Pick<LedgerRecord, 'setKey' | 'base' | 'num' | 'variant' | 'count'>;

async function loadUnhoused(): Promise<UnhousedRow[]> {
  const rows = await db.ledger.where('home').equals('unhoused').toArray();
  return rows
    .map(({ setKey, base, num, variant, count }) => ({ setKey, base, num, variant, count }))
    .sort(
      (a, b) => a.setKey.localeCompare(b.setKey) || a.base - b.base || a.num.localeCompare(b.num),
    );
}

/**
 * Owned copies with no home yet, read from the ledger. There is no database observer: it
 * loads once, then again whenever the ledger is rebuilt (which follows every write to the
 * collection or decks, a sync pull included) and when the tab regains focus.
 */
export function useUnhousedRows(): UnhousedRow[] {
  const [rows, setRows] = useState<UnhousedRow[]>([]);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      void loadUnhoused().then((found) => {
        if (!cancelled)
          setRows((prev) => (JSON.stringify(prev) === JSON.stringify(found) ? prev : found));
      });
    };
    load();
    const stop = onLedgerRebuilt(load);
    const onVisible = () => {
      if (document.visibilityState === 'visible') load();
    };
    window.addEventListener('focus', load);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      stop();
      window.removeEventListener('focus', load);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  return rows;
}

/** Just the count, for the nav badge: the same reads as `useUnhousedRows`. */
export function useUnhousedCount(): number {
  return useUnhousedRows().reduce((sum, row) => sum + row.count, 0);
}
