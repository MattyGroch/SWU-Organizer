import {
  printingNumbers,
  VARIANTS,
  type CatalogCard,
  type LoadedSet,
  type Printing,
  type VariantSlug,
} from '~/domain/catalog';
import { promoArtKey } from '~/data/binderSettings';
import { cardValue, ownedFor, type OwnedCounts, type VariantCounts } from '~/domain/ownership';
import type { DeckCardRef } from '~/domain/deckContents';
import type { PreconCatalogEntry } from '~/domain/precons';
import type { SetKey } from '~/domain/types';
import { buildCardRows, collectionTotals, EMPTY_FILTERS } from '~/features/binder/cardRows';
import type { CollectionTotals } from '~/features/binder/cardRows';

/**
 * The Stats page's whole-collection numbers. Pure, so they test without a database: the
 * page reads every owned row once and hands it here, indexed per set.
 */

type OwnershipBySet = ReadonlyMap<SetKey, ReadonlyMap<number, OwnedCounts>>;

/**
 * The collection with owned precons added in. A precon's own cards are never in the owned
 * table (it stays sealed, or lends them to a deck), but they are yours, so each counts as
 * a Normal copy: its whole list, once per copy of the precon. Copies a deck refilled
 * into a precon came from the binder and are already counted there, so this adds nothing
 * for them. Returns `ownership` itself when no precon is owned.
 */
export function withPreconCards(
  ownership: OwnershipBySet,
  precons: readonly PreconCatalogEntry[],
  preconOwnership: Readonly<Record<string, number>>,
): OwnershipBySet {
  const added = new Map<SetKey, Map<number, number>>();
  const add = (ref: DeckCardRef | undefined, copies: number) => {
    if (!ref || ref.count <= 0) return;
    const set = added.get(ref.setKey) ?? new Map<number, number>();
    set.set(ref.baseNumber, (set.get(ref.baseNumber) ?? 0) + ref.count * copies);
    added.set(ref.setKey, set);
  };
  for (const precon of precons) {
    const copies = Math.floor(preconOwnership[precon.key] ?? 0);
    if (copies <= 0) continue;
    const { leader, secondLeader, base, mainDeck, sideboard } = precon.contents;
    for (const ref of [leader, secondLeader, base, ...mainDeck, ...sideboard]) add(ref, copies);
  }
  if (added.size === 0) return ownership;

  const result = new Map<SetKey, Map<number, OwnedCounts>>();
  for (const [setKey, counts] of ownership) result.set(setKey, new Map(counts));
  for (const [setKey, bases] of added) {
    const set = result.get(setKey) ?? new Map<number, OwnedCounts>();
    for (const [base, n] of bases) {
      const had = set.get(base) ?? { total: 0, byVariant: {} };
      set.set(base, {
        ...had,
        total: had.total + n,
        byVariant: { ...had.byVariant, normal: (had.byVariant.normal ?? 0) + n },
      });
    }
    result.set(setKey, set);
  }
  return result;
}

/** Every set's playset counts and costs added together, for the all-sets bar. */
export function sumCompletions(completions: readonly SetCompletion[]): CollectionTotals {
  const sum: CollectionTotals = {
    cards: 0,
    complete: 0,
    partial: 0,
    missing: 0,
    value: 0,
    missingCost: 0,
    inBulk: 0,
  };
  for (const { totals } of completions) {
    for (const key of Object.keys(sum) as Array<keyof CollectionTotals>) sum[key] += totals[key];
  }
  return sum;
}

export type SetCompletion = {
  setKey: SetKey;
  label: string;
  totals: CollectionTotals;
  /** Every copy owned of the set's cards, any printing. */
  copies: number;
};

/** Each set's playset progress, as its binder's own bar counts it, in manifest order. */
export function setCompletions(
  sets: readonly LoadedSet[],
  ownership: ReadonlyMap<SetKey, ReadonlyMap<number, OwnedCounts>>,
): SetCompletion[] {
  return sets.map((set) => {
    const rows = buildCardRows(set, ownership.get(set.setKey) ?? new Map(), EMPTY_FILTERS);
    return {
      setKey: set.setKey,
      label: set.label,
      totals: collectionTotals(rows),
      copies: rows.reduce((sum, row) => sum + row.total, 0),
    };
  });
}

export type PrintingShare = { variant: VariantSlug; copies: number; share: number };

/** Copies per printing across the given ownership, most common first; empty printings left out. */
export function printingBreakdown(
  ownership: Iterable<ReadonlyMap<number, OwnedCounts>>,
): PrintingShare[] {
  const byVariant: VariantCounts = {};
  let total = 0;
  for (const set of ownership) {
    for (const counts of set.values()) {
      for (const [variant, n] of Object.entries(counts.byVariant) as Array<[VariantSlug, number]>) {
        byVariant[variant] = (byVariant[variant] ?? 0) + n;
        total += n;
      }
    }
  }
  return VARIANTS.filter((variant) => (byVariant[variant] ?? 0) > 0)
    .map((variant) => ({
      variant,
      copies: byVariant[variant]!,
      share: byVariant[variant]! / total,
    }))
    .sort((a, b) => b.copies - a.copies);
}

export type PrintingProgress = {
  /** Distinct printings of this kind you own at least one copy of. */
  owned: number;
  /** Printings of this kind in the set. */
  total: number;
};

/** Which special printings count together, e.g. Hyperspace and Hyperspace Foil. */
export const PRINTING_GROUPS = {
  hyperspace: ['hyperspace', 'hyperspace-foil'],
  showcase: ['showcase'],
  prestige: ['prestige', 'prestige-foil', 'prestige-serialized'],
  promo: ['promo', 'promo-foil'],
} as const satisfies Record<string, readonly VariantSlug[]>;

export type PrintingGroup = keyof typeof PRINTING_GROUPS;

/**
 * A "master set" view of one set: of each special printing kind, how many distinct
 * printings you own. A printing counts once however many copies of it you have.
 */
export function printingProgress(
  set: LoadedSet,
  owned: ReadonlyMap<number, OwnedCounts> | undefined,
): Record<PrintingGroup, PrintingProgress> {
  const out = Object.fromEntries(
    Object.keys(PRINTING_GROUPS).map((group) => [group, { owned: 0, total: 0 }]),
  ) as Record<PrintingGroup, PrintingProgress>;
  for (const card of set.cardsByBase.values()) {
    const counts = owned && ownedFor(owned, card.base);
    for (const printing of card.printings) {
      for (const [group, variants] of Object.entries(PRINTING_GROUPS) as Array<
        [PrintingGroup, readonly VariantSlug[]]
      >) {
        if (!variants.includes(printing.variant)) continue;
        out[group].total += 1;
        if ((counts?.byVariant[printing.variant] ?? 0) > 0) out[group].owned += 1;
      }
    }
  }
  return out;
}

export type CardHighlight = {
  setKey: SetKey;
  base: number;
  name: string;
  subtitle?: string;
  /** Copies owned, or their value, depending on the highlight. */
  amount: number;
};

export type CollectionHighlights = {
  copies: number;
  /** Distinct cards with at least one copy. */
  cards: number;
  value: number;
  /** Copies of the chase printings: Showcase, Prestige Serialized and Prestige Foil. */
  chase: { showcase: number; serialized: number; prestigeFoil: number };
  /** The card whose owned copies are worth the most together. */
  mostValuable?: CardHighlight;
};

export function collectionHighlights(
  sets: readonly LoadedSet[],
  ownership: ReadonlyMap<SetKey, ReadonlyMap<number, OwnedCounts>>,
): CollectionHighlights {
  const out: CollectionHighlights = {
    copies: 0,
    cards: 0,
    value: 0,
    chase: { showcase: 0, serialized: 0, prestigeFoil: 0 },
  };
  for (const set of sets) {
    const owned = ownership.get(set.setKey);
    if (!owned) continue;
    for (const card of set.cardsByBase.values()) {
      const counts = ownedFor(owned, card.base);
      if (counts.total <= 0) continue;
      const value = cardValue(counts, card, set.prices);
      const highlight = (amount: number): CardHighlight => ({
        setKey: set.setKey,
        base: card.base,
        name: card.name,
        subtitle: card.subtitle,
        amount,
      });
      out.copies += counts.total;
      out.cards += 1;
      out.value += value;
      out.chase.showcase += counts.byVariant.showcase ?? 0;
      out.chase.serialized += counts.byVariant['prestige-serialized'] ?? 0;
      out.chase.prestigeFoil += counts.byVariant['prestige-foil'] ?? 0;
      if (value > (out.mostValuable?.amount ?? 0)) out.mostValuable = highlight(value);
    }
  }
  return out;
}

export type DisplayCard = {
  setKey: SetKey;
  card: CatalogCard;
  printing: Printing;
  /** What one copy of this printing sells for; unknown for a promo whose number has no price. */
  price: number | undefined;
  /** Copies of this printing owned. */
  copies: number;
  /** The promo picture the binder shows for this card: which promo you own. */
  promoArt?: string;
};

/**
 * The printings worth showing off: the owned printings with the highest price per copy,
 * most valuable first. A printing appears once however many copies you own, and printings
 * with no price are left out.
 *
 * Promos are the exception. A card's promos (`P25-95`, `G25-2`) are one printing to the
 * collection, so which you own isn't recorded; the binder's promo picture choice stands
 * in for it. That choice sets the art and, where its number has a price, the price. An
 * unpriced choice is still shown, after the ranked cards. A promo with no choice is left
 * out when it has several numbers, as the price is the first number's alone — which may
 * be a far dearer promo than yours.
 */
export function displayCards(
  sets: readonly LoadedSet[],
  ownership: ReadonlyMap<SetKey, ReadonlyMap<number, OwnedCounts>>,
  limit: number,
  promoArt: Readonly<Record<string, string>> = {},
): DisplayCard[] {
  const priced: DisplayCard[] = [];
  const unpriced: DisplayCard[] = [];
  for (const set of sets) {
    const owned = ownership.get(set.setKey);
    if (!owned) continue;
    for (const card of set.cardsByBase.values()) {
      const counts = ownedFor(owned, card.base);
      if (counts.total <= 0) continue;
      const chosen = promoArt[promoArtKey(set.setKey, card.base)];
      const promoNumbers = card.printings
        .filter((p) => p.variant === 'promo')
        .flatMap((p) => printingNumbers(p));
      const choice = chosen && promoNumbers.includes(chosen) ? chosen : undefined;
      for (const printing of card.printings) {
        const copies = counts.byVariant[printing.variant] ?? 0;
        if (copies <= 0) continue;
        const isPromo = printing.variant === 'promo' || printing.variant === 'promo-foil';
        const ambiguous = printingNumbers(printing).length > 1;
        if (isPromo && ambiguous && choice) {
          // Foil promo prices sit under the plain number plus F (`P25-95F`).
          const number = printing.variant === 'promo-foil' ? `${choice}F` : choice;
          const price = set.prices.get(number);
          const item = { setKey: set.setKey, card, printing, price, copies, promoArt: choice };
          (price && price > 0 ? priced : unpriced).push(item);
          continue;
        }
        if (ambiguous) continue;
        const price = set.prices.get(printing.num) ?? 0;
        if (price > 0) priced.push({ setKey: set.setKey, card, printing, price, copies });
      }
    }
  }
  const byPrice = (a: DisplayCard, b: DisplayCard) =>
    (b.price ?? 0) - (a.price ?? 0) || a.card.name.localeCompare(b.card.name);
  return [...priced.sort(byPrice).slice(0, limit), ...unpriced.sort(byPrice)];
}
