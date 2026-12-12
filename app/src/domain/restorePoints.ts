import { parseDeckLibrary } from './decks';
import type { VariantSlug } from './catalog';
import type { SetKey } from './types';

/** The part of an owned row a restore point keeps: all of it, so a restore is exact. */
export type PointRow = {
  id: string;
  setKey: SetKey;
  base: number;
  num: string;
  variant: VariantSlug;
  count: number;
  bulk?: number;
  unhoused?: number;
  checked?: true;
  keepOut?: true;
  updatedAt: number;
};

/** What a restore point holds: every printing owned, and the deck library as stored. */
export type PointContent = { owned: readonly PointRow[]; decksJson: string | null };

export type PointSummary = { printings: number; copies: number; decks: number };

/** Why a point was taken: a person asked, a risky action was about to run, or the daily one. */
export type PointKind = 'manual' | 'auto' | 'daily' | 'before-restore';

export function summarize(content: PointContent): PointSummary {
  const library = parseDeckLibrary(content.decksJson);
  return {
    printings: content.owned.filter((r) => r.count > 0).length,
    copies: content.owned.reduce((sum, r) => sum + Math.max(0, r.count), 0),
    decks: library.customDecks.length,
  };
}

/**
 * A short fingerprint of what a point holds, so a point identical to the one before it is
 * not stored again. Order and the rows' timestamps don't matter.
 */
export function signature(content: PointContent): string {
  const rows = content.owned
    .filter((r) => r.count > 0)
    .map((r) =>
      [r.id, r.count, r.bulk ?? 0, r.unhoused ?? 0, r.checked ? 1 : 0, r.keepOut ? 1 : 0].join(':'),
    )
    .sort();
  const text = `${rows.join('|')}#${content.decksJson ?? ''}`;
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
  return `${rows.length}-${text.length}-${hash.toString(36)}`;
}

export type PrintingChange = {
  setKey: SetKey;
  num: string;
  base: number;
  /** Copies now. */
  from: number;
  /** Copies after restoring. */
  to: number;
};

export type InventoryDiff = {
  added: PrintingChange[];
  removed: PrintingChange[];
  changed: PrintingChange[];
  copiesDelta: number;
};

const where = (r: PointRow) => [r.count, r.bulk ?? 0, r.unhoused ?? 0, r.checked, r.keepOut].join();

/** What restoring `point` would do to the `current` inventory, printing by printing. */
export function diffInventory(
  current: readonly PointRow[],
  point: readonly PointRow[],
): InventoryDiff {
  const now = new Map(current.filter((r) => r.count > 0).map((r) => [r.id, r]));
  const then = new Map(point.filter((r) => r.count > 0).map((r) => [r.id, r]));
  const out: InventoryDiff = { added: [], removed: [], changed: [], copiesDelta: 0 };
  const change = (row: PointRow, from: number, to: number): PrintingChange => ({
    setKey: row.setKey,
    num: row.num,
    base: row.base,
    from,
    to,
  });
  for (const [id, row] of then) {
    const have = now.get(id);
    if (!have) out.added.push(change(row, 0, row.count));
    else if (where(have) !== where(row)) out.changed.push(change(row, have.count, row.count));
    out.copiesDelta += row.count - (have?.count ?? 0);
  }
  for (const [id, row] of now) {
    if (then.has(id)) continue;
    out.removed.push(change(row, row.count, 0));
    out.copiesDelta -= row.count;
  }
  const order = (a: PrintingChange, b: PrintingChange) =>
    a.setKey.localeCompare(b.setKey) || a.base - b.base || a.num.localeCompare(b.num);
  out.added.sort(order);
  out.removed.sort(order);
  out.changed.sort(order);
  return out;
}

export type DeckDiff = { added: string[]; removed: string[]; changed: string[] };

/** Which saved decks restoring `point` would bring back, remove or revert, by name. */
export function diffDecks(currentJson: string | null, pointJson: string | null): DeckDiff {
  const now = new Map(parseDeckLibrary(currentJson).customDecks.map((d) => [d.id, d]));
  const then = new Map(parseDeckLibrary(pointJson).customDecks.map((d) => [d.id, d]));
  const out: DeckDiff = { added: [], removed: [], changed: [] };
  for (const [id, deck] of then) {
    const have = now.get(id);
    if (!have) out.added.push(deck.name);
    else if (JSON.stringify(have) !== JSON.stringify(deck)) out.changed.push(deck.name);
  }
  for (const [id, deck] of now) if (!then.has(id)) out.removed.push(deck.name);
  return out;
}

export type PointMeta = { id: string; createdAt: number; kind: PointKind };

const DAY = 86_400_000;

/**
 * Which points to delete so the history stays small. Kept: the newest `recent` automatic
 * points, then the newest point of each of the last `days` days and `weeks` weeks. Manual
 * points are the user's own: they stay until deleted, up to `manualCap`, newest first.
 */
export function pointsToPrune(
  points: readonly PointMeta[],
  now: number,
  { recent = 10, days = 7, weeks = 4, manualCap = 20 } = {},
): string[] {
  const newestFirst = [...points].sort((a, b) => b.createdAt - a.createdAt);
  const keep = new Set<string>();
  const manual = newestFirst.filter((p) => p.kind === 'manual');
  manual.slice(0, manualCap).forEach((p) => keep.add(p.id));
  const auto = newestFirst.filter((p) => p.kind !== 'manual');
  auto.slice(0, recent).forEach((p) => keep.add(p.id));
  const seenDays = new Set<number>();
  const seenWeeks = new Set<number>();
  for (const p of auto) {
    const age = Math.floor((now - p.createdAt) / DAY);
    if (age < days && !seenDays.has(age)) {
      seenDays.add(age);
      keep.add(p.id);
    }
    const weekAge = Math.floor(age / 7);
    if (weekAge < weeks && !seenWeeks.has(weekAge)) {
      seenWeeks.add(weekAge);
      keep.add(p.id);
    }
  }
  return newestFirst.filter((p) => !keep.has(p.id)).map((p) => p.id);
}
