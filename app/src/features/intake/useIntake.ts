import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo } from 'react';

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

/**
 * Copies a built deck holds that the collection doesn't own: they have no home to go back
 * to. Live, so assigning or fixing one clears it.
 */
export function useOrphans(): Orphan[] {
  return (
    useLiveQuery(async () => {
      const library = await readDeckLibrary();
      // Only the cards built decks hold can be orphaned, so read just those owned rows
      // rather than the whole collection on every change.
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
    }, []) ?? NO_ORPHANS
  );
}

const NO_ORPHANS: Orphan[] = [];
