import type { Printing, VariantSlug, LoadedSet } from '~/domain/catalog';
import type { SetKey } from '~/domain/types';

/** The rows the promo check reads: an owned promo, and whether it was confirmed. */
export type PromoRow = {
  setKey: SetKey;
  base: number;
  num: string;
  variant: VariantSlug;
  count: number;
  bulk?: number;
  unhoused?: number;
  checked?: boolean;
};

/** One card's copies of one promo variant, which can be any of several promo numbers. */
export type PromoGroup = {
  setKey: SetKey;
  base: number;
  variant: VariantSlug;
  /** Every promo number of this variant the card has, in catalog order. */
  options: Printing[];
  /** What is recorded now, by exact number. */
  held: Record<string, number>;
  total: number;
  bulk: number;
  unhoused: number;
  /** Some of the copies were never confirmed. */
  unchecked: boolean;
};

const isPromo = (variant: VariantSlug) => variant === 'promo' || variant === 'promo-foil';

/**
 * Owned promos of cards that have more than one promo number: the copies a person has to
 * look at to say which version each one is. A card with a single promo number never
 * appears, since there is nothing to tell apart. In catalog order (set, then card).
 */
export function promoGroups(
  rows: readonly PromoRow[],
  sets: ReadonlyMap<SetKey, LoadedSet>,
): PromoGroup[] {
  const groups = new Map<string, PromoGroup>();
  for (const row of rows) {
    if (row.count <= 0 || !isPromo(row.variant)) continue;
    const options = (sets.get(row.setKey)?.exactByBase.get(row.base) ?? []).filter(
      (p) => p.variant === row.variant,
    );
    if (options.length < 2 || !options.some((p) => p.num === row.num)) continue;
    const key = `${row.setKey}:${row.base}:${row.variant}`;
    const group = groups.get(key) ?? {
      setKey: row.setKey,
      base: row.base,
      variant: row.variant,
      options,
      held: {},
      total: 0,
      bulk: 0,
      unhoused: 0,
      unchecked: false,
    };
    group.held[row.num] = (group.held[row.num] ?? 0) + row.count;
    group.total += row.count;
    group.bulk += Math.min(row.bulk ?? 0, row.count);
    group.unhoused += Math.min(row.unhoused ?? 0, row.count - Math.min(row.bulk ?? 0, row.count));
    if (!row.checked) group.unchecked = true;
    groups.set(key, group);
  }
  const order = [...sets.keys()];
  return [...groups.values()].sort(
    (a, b) =>
      order.indexOf(a.setKey) - order.indexOf(b.setKey) ||
      a.base - b.base ||
      a.variant.localeCompare(b.variant),
  );
}
