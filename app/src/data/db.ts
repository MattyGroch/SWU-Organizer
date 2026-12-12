import Dexie, { type EntityTable } from 'dexie';

import type { VariantSlug } from '~/domain/catalog';
import type { ChangeEntry } from '~/domain/changeLog';
import type { LedgerHome } from '~/domain/ledgerDerive';
import type { Pull, StackFate } from '~/domain/putAway';
import type { SetKey } from '~/domain/types';

import { storageHealth, watchStorage } from './storageHealth';

/**
 * One row per printing you own, with an uncapped count.
 *
 * A row per printing — rather than one JSON blob per set — is the point of moving off
 * localStorage. The hot path during a pack-opening session is "+1 to one printing", and
 * that now writes a single small record. The legacy app re-canonicalized and
 * re-serialized the entire set's inventory synchronously on every `+` keypress.
 *
 * `count` is deliberately NOT clamped to the playset quota. The legacy
 * `canonicalizeInventory` did `Math.min(total, quota)`, so importing a 4th copy of a
 * common stored 3 and silently discarded the rest. What you own and what fits in the
 * binder are different questions; the binder count is derived.
 */
export type OwnedPrinting = {
  /** `${setKey}:${num}` — stable and unique across sets. */
  id: string;
  setKey: SetKey;
  /** Canonical card number; the binder slot this printing files into. */
  base: number;
  /** Printing number as the catalog spells it, e.g. "059", "059F", "1152". */
  num: string;
  variant: VariantSlug;
  /** Every copy owned, wherever it is. */
  count: number;
  /**
   * How many of `count` live in the bulk box rather than the binder; never more than
   * `count`, and absent when none do. Stored, not derived: the box never refills the
   * binder, so which copies sit where cannot be worked out from totals.
   */
  bulk?: number;
  /**
   * How many of `count` have no home yet: owned, but in no binder pocket, bulk box or deck
   * until put away. Never more than `count - bulk`, and absent when none are.
   */
  unhoused?: number;
  /**
   * A promo whose exact version has been confirmed (see the promo check). Absent means
   * "recorded, never looked at"; only promos of cards with several promo numbers use it.
   */
  checked?: true;
  /**
   * Never pulled into a deck: a build skips this printing's copies and a better printing
   * never displaces them from the pocket. All copies of the printing, not a count. Copies
   * already in a deck stay there.
   */
  keepOut?: true;
  updatedAt: number;
};

/** Saved decks and precon ownership, kept as one record so it syncs atomically. */
export type DeckLibraryRow = {
  id: 'library';
  json: string;
  updatedAt: number;
};

/**
 * Where copies live: one row per exact printing per home (docs/ledger-v3.md). For now it is
 * worked out from `owned` and the deck library and kept up to date after every change, so it
 * can be dropped and rebuilt at any time without losing anything. A row with `unverified`
 * is a deck copy the collection has no record of owning; it is not counted as owned.
 */
export type LedgerRecord = {
  /** `${setKey}:${num}@${home}`; `${setKey}:${base}:${variant}!@${home}` when unverified. */
  id: string;
  setKey: SetKey;
  base: number;
  /** Empty when `unverified`: nobody owns the printing, so its number is not known. */
  num: string;
  variant: VariantSlug;
  home: LedgerHome;
  count: number;
  unverified?: true;
  /** Set for unverified rows, so the deck that holds them can be named. */
  deckId?: string;
  updatedAt: number;
};

export type MetaRow = {
  key: string;
  value: string;
};

/** Downscaled card art, keyed by its CDN URL. See `images.ts` for why it is cached. */
export type CardImageRow = {
  url: string;
  blob: Blob;
  width: number;
  fetchedAt: number;
};

/**
 * A group of cards waiting to be added to the collection, reviewed before they count.
 *
 * `deck` batches come from "Add to collection" on a saved deck: committing adds the cards
 * and marks that deck built with them in its box. With `missingOnly`, they came from "Add
 * missing" and are only the cards the deck lacked, joining whatever its box already holds. `scan` batches are for the scanner.
 * `deckScan` batches are a built deck run through the scanner: building one saves it as a
 * deck, then commits it like a `deck` batch. `manual` batches are cards looked up by name on
 * Intake, for a one-off card with no camera involved.
 */
export type IntakeBatch = {
  id: string;
  kind: 'deck' | 'scan' | 'deckScan' | 'manual';
  label: string;
  deckId?: string;
  missingOnly?: boolean;
  createdAt: number;
};

/** One printing in a batch. A card split across variants is several lines. */
export type IntakeLine = {
  id: string;
  batchId: string;
  setKey: SetKey;
  base: number;
  num: string;
  variant: VariantSlug;
  count: number;
  /** Insertion order, so lines keep their place as they are edited. */
  order: number;
};

/**
 * A physical stack of scanned cards, in the order they were scanned, kept so the stack can
 * be put away without reading card numbers (see `domain/putAway.ts`).
 *
 * Scans land in the open stack — the newest one not yet closed. Committing the scan batch,
 * or starting to put the stack away, closes it: later scans start a new stack, and the
 * steps already walked stay valid. A stack outlives its batch until it is put away.
 */
export type StackRow = {
  id: string;
  label: string;
  createdAt: number;
  closedAt?: number;
  /** Sorters in use, chosen when putting away starts. */
  sorters?: number;
  /** Steps of the put-away plan already done. */
  step: number;
  /**
   * The cards as they were when putting away started, in scan order: the plan is made from
   * these, so correcting a card partway through never moves the piles already dealt.
   */
  plan?: StackPlanCard[];
  /** Cards taken out of the plan partway through, in order (see `domain/putAway.ts`). */
  pulls?: Pull[];
  /**
   * Made from cards already owned but unhoused (by "Put all away" on Intake), not from
   * scans: its cards are never queued in Intake, so corrections go to the collection.
   */
  fromUnhoused?: true;
};

export type StackPlanCard = Omit<StackCardRow, 'stackId' | 'seq'>;

/** One physical card in a stack: the scan order is `seq`, one row per copy. */
export type StackCardRow = {
  id: string;
  stackId: string;
  seq: number;
  setKey: SetKey;
  base: number;
  num: string;
  variant: VariantSlug;
  fate: StackFate;
  swapOut?: { num: string; variant: VariantSlug };
};

export function printingId(setKey: SetKey, num: string): string {
  return `${setKey}:${num}`;
}

/** A row for a printing not owned yet, ready for `withCount`. */
export function emptyOwnedRow(
  setKey: SetKey,
  base: number,
  printing: { num: string; variant: VariantSlug },
): OwnedPrinting {
  return {
    id: printingId(setKey, printing.num),
    setKey,
    base,
    num: printing.num,
    variant: printing.variant,
    count: 0,
    updatedAt: 0,
  };
}

/**
 * `row` at a new total. Copies added go to the binder; copies removed leave the binder
 * first, and the bulk count only drops once the binder has none left.
 */
export function withCount(row: OwnedPrinting, count: number, now: number): OwnedPrinting {
  const { bulk, unhoused, ...rest } = row;
  const kept = Math.min(bulk ?? 0, count);
  const keptUnhoused = Math.min(unhoused ?? 0, count - kept);
  return {
    ...rest,
    count,
    ...(kept > 0 && { bulk: kept }),
    ...(keptUnhoused > 0 && { unhoused: keptUnhoused }),
    updatedAt: now,
  };
}

/** A change log entry as stored (see `data/changeLog.ts`). */
export type ChangeLogRow = ChangeEntry;

/** A restore point as stored (see `data/restorePoints.ts`). */
export type RestorePointRow = {
  id: string;
  createdAt: number;
  kind: 'manual' | 'auto' | 'daily' | 'before-restore';
  reason: string;
  owned: OwnedPrinting[];
  decksJson: string | null;
  summary: { printings: number; copies: number; decks: number };
  signature: string;
};

export class SwuDatabase extends Dexie {
  owned!: EntityTable<OwnedPrinting, 'id'>;
  deckLibrary!: EntityTable<DeckLibraryRow, 'id'>;
  meta!: EntityTable<MetaRow, 'key'>;
  ledger!: EntityTable<LedgerRecord, 'id'>;
  cardImages!: EntityTable<CardImageRow, 'url'>;
  intakeBatches!: EntityTable<IntakeBatch, 'id'>;
  intakeLines!: EntityTable<IntakeLine, 'id'>;
  stacks!: EntityTable<StackRow, 'id'>;
  stackCards!: EntityTable<StackCardRow, 'id'>;
  changeLog!: EntityTable<ChangeLogRow, 'id'>;
  restorePoints!: EntityTable<RestorePointRow, 'id'>;

  constructor(name = 'swu-organizer') {
    super(name);
    this.version(1).stores({
      // `[setKey+base]` powers the binder's per-slot lookups; `setKey` powers set totals.
      owned: 'id, setKey, base, variant, [setKey+base]',
      deckLibrary: 'id',
      meta: 'key',
    });

    // Image cache added separately so an existing collection is never rebuilt to get it.
    this.version(2).stores({
      cardImages: 'url, fetchedAt',
    });

    // The intake queue: additive, so existing data is untouched by the upgrade.
    this.version(3).stores({
      intakeBatches: 'id, createdAt, deckId',
      intakeLines: 'id, batchId',
    });

    // Scanned stacks, card by card in scan order: additive like the intake queue.
    this.version(4).stores({
      stacks: 'id, createdAt',
      stackCards: 'id, stackId',
    });

    // The master ledger: additive, derived from `owned` and the deck library, so an
    // existing collection is untouched by the upgrade and the table can be rebuilt.
    this.version(5).stores({
      ledger: 'id, setKey, [setKey+base], home',
    });

    // Restore points: snapshots of the collection and decks, kept on this device. Additive
    // and local only: never synced, so no other device or the server sees them.
    this.version(6).stores({
      restorePoints: 'id, createdAt',
    });

    // The change log: what changed and when, kept on this device. Additive and local only:
    // never synced, so no other device or the server sees it.
    this.version(7).stores({
      changeLog: 'id, at, groupId, key',
    });
  }
}

export const db = new SwuDatabase();
// Every request is watched, so storage that stops answering says so (see storageHealth).
db.use(watchStorage(storageHealth));

export async function readMeta(database: SwuDatabase, key: string): Promise<string | undefined> {
  return (await database.meta.get(key))?.value;
}

export async function writeMeta(database: SwuDatabase, key: string, value: string): Promise<void> {
  await database.meta.put({ key, value });
}
