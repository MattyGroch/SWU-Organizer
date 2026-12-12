import {
  pointsToPrune,
  signature,
  summarize,
  type PointContent,
  type PointKind,
  type PointRow,
  type PointSummary,
} from '~/domain/restorePoints';
import type { SetKey } from '~/domain/types';

import { labelled } from './changeLog';
import { notifyDeckLibraryChanged, notifyInventoryChanged } from './changes';
import {
  db,
  type DeckLibraryRow,
  type OwnedPrinting,
  type RestorePointRow,
  type SwuDatabase,
} from './db';

/** A snapshot of the collection and the deck library, kept on this device. */
export type RestorePoint = PointContent & {
  id: string;
  createdAt: number;
  kind: PointKind;
  /** What was about to happen, or why the point exists: "Before import". */
  reason: string;
  summary: PointSummary;
  /** Fingerprint of the content, so an unchanged collection isn't stored twice. */
  signature: string;
};

const DAILY_AFTER = 20 * 3_600_000;

const newId = () => crypto.randomUUID();

async function readContent(database: SwuDatabase): Promise<PointContent> {
  const [owned, library] = await Promise.all([
    database.owned.toArray(),
    database.deckLibrary.get('library'),
  ]);
  return { owned: owned.filter((r) => r.count > 0), decksJson: library?.json ?? null };
}

/** Every point, newest first. */
export async function listRestorePoints(database: SwuDatabase = db): Promise<RestorePoint[]> {
  return (await database.restorePoints.orderBy('createdAt').reverse().toArray()) as RestorePoint[];
}

async function prune(database: SwuDatabase, now: number): Promise<void> {
  const all = await database.restorePoints.toArray();
  const doomed = pointsToPrune(all, now);
  if (doomed.length) await database.restorePoints.bulkDelete(doomed);
}

/**
 * Keeps the collection as it is now, so it can be put back. Skipped, returning the point it
 * matches, when nothing has changed since the newest point (a manual point is always kept).
 * Never throws: a failed snapshot must not stop the action it was taken for.
 */
export async function takeRestorePoint(
  reason: string,
  kind: PointKind = 'auto',
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<RestorePoint | null> {
  try {
    const content = await readContent(database);
    const sig = signature(content);
    const newest = (await database.restorePoints.orderBy('createdAt').reverse().first()) as
      RestorePoint | undefined;
    if (newest && newest.signature === sig && kind !== 'manual') return newest;
    const point: RestorePoint = {
      id: newId(),
      createdAt: now,
      kind,
      reason,
      ...content,
      summary: summarize(content),
      signature: sig,
    };
    await database.restorePoints.add(point as unknown as RestorePointRow);
    await prune(database, now);
    return point;
  } catch {
    return null;
  }
}

/** The daily point: taken when the newest one is older than about a day. */
export async function ensureDailyPoint(
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<RestorePoint | null> {
  const newest = await database.restorePoints.orderBy('createdAt').reverse().first();
  if (newest && now - newest.createdAt < DAILY_AFTER) return null;
  const content = await readContent(database);
  // Nothing to keep yet: an empty collection has nothing to roll back to.
  if (content.owned.length === 0 && !content.decksJson) return null;
  return takeRestorePoint('Daily', 'daily', database, now);
}

export type RestoreAreas = { inventory: boolean; decks: boolean };

export type RestoreResult = {
  /** The point taken just before, so the restore can be undone. */
  undo: RestorePoint | null;
  setsTouched: number;
};

/**
 * Puts a point back, for the areas chosen. It is an ordinary edit: it replaces the local
 * rows and says so, and sync carries the change to the other devices like any other. A
 * point is taken first, so the restore can be undone.
 */
async function restorePointImpl(
  point: RestorePoint,
  areas: RestoreAreas,
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<RestoreResult> {
  const undo = await takeRestorePoint('Before restore', 'before-restore', database, now);
  const sets = new Set<SetKey>();
  await database.transaction('rw', database.owned, database.deckLibrary, async () => {
    if (areas.inventory) {
      for (const row of await database.owned.toArray()) sets.add(row.setKey);
      for (const row of point.owned) sets.add(row.setKey);
      await database.owned.toCollection().delete();
      if (point.owned.length) {
        await database.owned.bulkPut(point.owned.map((r: PointRow) => ({ ...r }) as OwnedPrinting));
      }
    }
    if (areas.decks) {
      if (point.decksJson === null) await database.deckLibrary.delete('library');
      else {
        const row: DeckLibraryRow = { id: 'library', json: point.decksJson, updatedAt: now };
        await database.deckLibrary.put(row);
      }
    }
  });
  for (const setKey of sets) notifyInventoryChanged(setKey);
  if (areas.decks) notifyDeckLibraryChanged();
  return { undo, setsTouched: sets.size };
}

/** Restores exactly what a point held, both areas: the undo for a restore. */
async function undoRestoreImpl(
  point: RestorePoint,
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<void> {
  await restorePointImpl(point, { inventory: true, decks: true }, database, now);
}

export async function deleteRestorePoint(id: string, database: SwuDatabase = db): Promise<void> {
  await database.restorePoints.delete(id);
}

// A restore is an ordinary edit; the change log shows it under this name.
export const restorePoint = labelled('Restore', restorePointImpl);
export const undoRestore = labelled('Undo restore', undoRestoreImpl);
