import type { VariantSlug } from './catalog';
import { cardKey, heldByHome } from './deckBuild';
import type { DeckLibrary } from './decks';
import {
  addVariants,
  indexOwnership,
  ownedFor,
  pocketCounts,
  pocketRoom,
  type OwnedRowLike,
  type VariantCounts,
} from './ownership';
import type { SetKey } from './types';

/** The part of an owned row the ledger reads. */
export type LedgerRow = { setKey: SetKey; base: number; variant: VariantSlug; count: number };

/** Copies a built deck's box holds that the collection has no record of owning. */
export type Orphan = {
  setKey: SetKey;
  baseNumber: number;
  variant: VariantSlug;
  count: number;
  deckId: string;
  deckName: string;
};

/**
 * Orphaned cards: copies in a built deck's box beyond what the collection owns of that
 * printing. Homes are derived from the owned counts (binder = count - bulk - held in decks),
 * so a copy a deck holds but nobody owns has no home to return to: it is the one way a
 * card can go missing from the books.
 *
 * Decks are walked in library order, each taking from what is owned first, so the deck that
 * runs past it is the one named. Owned precons are skipped: their copies are in the precon's
 * box, not the collection.
 */
export function findOrphans(rows: readonly LedgerRow[], library: DeckLibrary): Orphan[] {
  const unclaimed = new Map<string, number>();
  for (const row of rows) {
    if (row.count <= 0) continue;
    const key = `${cardKey(row.setKey, row.base)}|${row.variant}`;
    unclaimed.set(key, (unclaimed.get(key) ?? 0) + row.count);
  }

  const orphans: Orphan[] = [];
  for (const deck of library.customDecks) {
    if (deck.precon || !deck.constructed) continue;
    const wanted = new Map<
      string,
      { ref: (typeof deck.pulledCards)[number]; variant: VariantSlug; count: number }
    >();
    for (const ref of deck.pulledCards) {
      // A ref with no recorded printings is the silent-Normal case: all Normal.
      const variants = ref.variants ?? { normal: ref.count };
      for (const [variant, count] of Object.entries(variants) as Array<[VariantSlug, number]>) {
        if (!count || count <= 0) continue;
        const key = `${cardKey(ref.setKey, ref.baseNumber)}|${variant}`;
        const entry = wanted.get(key) ?? { ref, variant, count: 0 };
        entry.count += count;
        wanted.set(key, entry);
      }
    }
    for (const [key, { ref, variant, count }] of wanted) {
      const have = unclaimed.get(key) ?? 0;
      const covered = Math.min(have, count);
      unclaimed.set(key, have - covered);
      if (count > covered) {
        orphans.push({
          setKey: ref.setKey,
          baseNumber: ref.baseNumber,
          variant,
          count: count - covered,
          deckId: deck.id,
          deckName: deck.name,
        });
      }
    }
  }
  return orphans;
}

/** Total orphaned copies, for the badge. */
export const orphanCount = (orphans: readonly Orphan[]) =>
  orphans.reduce((sum, orphan) => sum + orphan.count, 0);

/** Where an orphaned copy should go, by the same rule Intake and put-away use. */
export type HomeAdvice =
  /** The binder pocket has room. */
  | { kind: 'binder' }
  /** The pocket is full, but this copy beats its weakest, which moves to the bulk box. */
  | { kind: 'binder-bump'; replaces: VariantSlug }
  /** The pocket is full of copies at least as good: the bulk box. */
  | { kind: 'bulk' };

/**
 * The recommended home for one more copy of `variant`: judged against what is physically in
 * the card's binder pocket, so copies out in decks leave room. `rows` are the card's owned
 * printings (without the orphan: it is not owned yet).
 */
export function adviseHome(
  rows: readonly OwnedRowLike[],
  library: DeckLibrary,
  setKey: SetKey,
  base: number,
  variant: VariantSlug,
  quota: number,
  /**
   * Copies already given a binder home in this run. They are still out in the deck, so they
   * are not in the pocket yet, but they will be when it comes home: count them.
   */
  pending: VariantCounts = {},
): HomeAdvice {
  const held = heldByHome(library).get(cardKey(setKey, base))?.binder ?? {};
  const pocket = pocketCounts(ownedFor(indexOwnership(rows), base), { binder: held, bulk: {} });
  const room = pocketRoom(addVariants(pocket.byVariant, pending), quota, variant);
  if (room.kind === 'room') return { kind: 'binder' };
  if (room.kind === 'upgrade') return { kind: 'binder-bump', replaces: room.replaces };
  return { kind: 'bulk' };
}
