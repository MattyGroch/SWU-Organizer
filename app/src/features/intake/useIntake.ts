import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';

import { db, type IntakeBatch, type IntakeLine } from '~/data/db';
import { readDeckLibrary } from '~/data/deckLibrary';
import { findOrphans, type Orphan } from '~/domain/ledger';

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

async function loadOrphans(): Promise<Orphan[]> {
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

const sameOrphans = (a: Orphan[], b: Orphan[]) => JSON.stringify(a) === JSON.stringify(b);

const NO_ORPHANS: Orphan[] = [];
