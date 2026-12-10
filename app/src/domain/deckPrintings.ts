import type { VariantSlug } from './catalog';
import type { SavedDeck } from './decks';
import { VALUE_ORDER, sumVariants } from './ownership';
import type { SetKey } from './types';

export type PrintingEntry = { variant: VariantSlug; count: number; fromBulk: number };

export type DeckPrintingRow = {
  setKey: SetKey;
  baseNumber: number;
  count: number;
  /** Most valuable first. Empty when the box doesn't record which printings it holds. */
  printings: PrintingEntry[];
  /** Copies whose printing isn't recorded (a box built before printings were tracked). */
  unrecorded: number;
};

export type DeckPrintings = {
  rows: DeckPrintingRow[];
  /** Copies per printing across the whole box. */
  totals: PrintingEntry[];
  /** Copies in the box with no recorded printing. */
  unrecorded: number;
};

/**
 * What a built deck's box holds, printing by printing, read from `pulledCards`. Cards on
 * loan from a precon aren't listed: their printings belong to the precon.
 */
export function deckPrintings(deck: SavedDeck): DeckPrintings {
  const totals = new Map<VariantSlug, PrintingEntry>();
  let unrecordedTotal = 0;

  const rows = deck.pulledCards.map((ref): DeckPrintingRow => {
    const printings = VALUE_ORDER.flatMap((variant): PrintingEntry[] => {
      const count = ref.variants?.[variant] ?? 0;
      if (count <= 0) return [];
      const fromBulk = Math.min(ref.fromBulk?.[variant] ?? 0, count);
      const total = totals.get(variant) ?? { variant, count: 0, fromBulk: 0 };
      total.count += count;
      total.fromBulk += fromBulk;
      totals.set(variant, total);
      return [{ variant, count, fromBulk }];
    });
    const unrecorded = Math.max(0, ref.count - sumVariants(ref.variants ?? {}));
    unrecordedTotal += unrecorded;
    return {
      setKey: ref.setKey,
      baseNumber: ref.baseNumber,
      count: ref.count,
      printings,
      unrecorded,
    };
  });

  return {
    rows,
    totals: VALUE_ORDER.flatMap((variant) => totals.get(variant) ?? []),
    unrecorded: unrecordedTotal,
  };
}
