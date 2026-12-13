import type { OwnedPrinting } from '~/data/db';
import { VARIANTS, exactLabel, type LoadedSet } from '~/domain/catalog';
import { binderLayout } from '~/domain/binder';
import { cardKey, deckHoldings } from '~/domain/deckBuild';
import { promoGroups } from '~/domain/promoCheck';
import { matchesCardTraits, type Filters } from '~/features/binder/cardRows';
import type { DeckLibrary } from '~/domain/decks';
import type { SetKey } from '~/domain/types';

/** One place some copies of a printing are. */
export type Place =
  | { kind: 'binder'; page: number; row: number; column: number; count: number }
  | { kind: 'bulk'; count: number }
  | { kind: 'deck'; deckId: string; name: string; count: number }
  /** Owned, but not put away anywhere yet. */
  | { kind: 'unhoused'; count: number };

export type PlaceKind = Place['kind'];

/** One owned printing: how many copies, and where each of them is. */
export type AllRow = {
  id: string;
  setKey: SetKey;
  base: number;
  num: string;
  name: string;
  subtitle?: string;
  variant: OwnedPrinting['variant'];
  /** The printing's name, with its promo number when the card has several of that variant. */
  printing: string;
  count: number;
  places: Place[];
  keepOut: boolean;
  /** A promo of a card with several promo numbers, never confirmed (see the promo check). */
  toConfirm: boolean;
  /** From the catalog: absent when the card isn't in it. */
  type?: string;
  cost?: number;
  aspects: string[];
  rarity?: string;
};

type Source = Pick<
  OwnedPrinting,
  'setKey' | 'base' | 'num' | 'variant' | 'count' | 'bulk' | 'unhoused'
> & {
  /** Marked as never to go into a deck. */ keepOut?: boolean;
  /** A promo's "these copies were identified" mark. */ checked?: boolean;
};

const variantOrder = (variant: OwnedPrinting['variant']) => VARIANTS.indexOf(variant);

/**
 * Every owned printing, with where its copies are: the binder pocket (page, row and column),
 * the bulk box, each built deck holding some, and the copies waiting for a home. In catalog
 * order. A card's copies are shared out among the places by the same rules the rest of the
 * app uses: a printing's bulk and unhoused copies are its own; what decks hold is taken from
 * the binder and the box. Decks record a printing's variant but not which promo, so with two
 * promos of one variant their deck copies come off the allowed one first.
 */
export function buildAllRows(
  owned: readonly Source[],
  library: DeckLibrary,
  sets: ReadonlyMap<SetKey, LoadedSet>,
  setOrder: readonly SetKey[],
): AllRow[] {
  const names = new Map(library.customDecks.map((d) => [d.id, d.name]));
  const holdings = deckHoldings(library);
  const order = (key: SetKey) => {
    const i = setOrder.indexOf(key);
    return i === -1 ? setOrder.length : i;
  };

  const rows = owned
    .filter((r) => r.count > 0)
    .sort(
      (a, b) =>
        order(a.setKey) - order(b.setKey) ||
        a.base - b.base ||
        variantOrder(a.variant) - variantOrder(b.variant) ||
        Number(Boolean(a.keepOut)) - Number(Boolean(b.keepOut)) ||
        a.num.localeCompare(b.num),
    );

  type Left = { binder: number; bulk: number; places: Place[] };
  const left = new Map<Source, Left>();
  for (const row of rows) {
    const bulk = Math.min(row.bulk ?? 0, row.count);
    const unhoused = Math.min(row.unhoused ?? 0, row.count - bulk);
    left.set(row, {
      binder: row.count - bulk - unhoused,
      bulk,
      places: unhoused > 0 ? [{ kind: 'unhoused', count: unhoused }] : [],
    });
  }

  // What each deck holds of a printing's variant is taken from its rows in order.
  const byCardVariant = new Map<string, Source[]>();
  for (const row of rows) {
    const key = `${cardKey(row.setKey, row.base)}|${row.variant}`;
    byCardVariant.set(key, [...(byCardVariant.get(key) ?? []), row]);
  }
  for (const [deckId, deckCards] of holdings) {
    for (const [key, homes] of deckCards) {
      for (const variant of new Set([...Object.keys(homes.binder), ...Object.keys(homes.bulk)])) {
        const candidates = byCardVariant.get(`${key}|${variant}`) ?? [];
        for (const home of ['binder', 'bulk'] as const) {
          let wanted = homes[home][variant as keyof typeof homes.binder] ?? 0;
          for (const row of candidates) {
            if (wanted <= 0) break;
            const mine = left.get(row)!;
            const take = Math.min(wanted, mine[home]);
            if (take <= 0) continue;
            mine[home] -= take;
            wanted -= take;
            const existing = mine.places.find((p) => p.kind === 'deck' && p.deckId === deckId);
            if (existing) existing.count += take;
            else
              mine.places.push({
                kind: 'deck',
                deckId,
                name: names.get(deckId) ?? '',
                count: take,
              });
          }
        }
      }
    }
  }

  const unconfirmed = new Set(
    promoGroups(rows, sets)
      .filter((g) => g.unchecked)
      .map((g) => `${g.setKey}:${g.base}:${g.variant}`),
  );
  return rows.map((row) => {
    const set = sets.get(row.setKey);
    const card = set?.cardsByBase.get(row.base);
    const mine = left.get(row)!;
    const places: Place[] = [];
    if (mine.binder > 0) {
      places.push({ kind: 'binder', ...binderLayout(row.base), count: mine.binder });
    }
    if (mine.bulk > 0) places.push({ kind: 'bulk', count: mine.bulk });
    places.push(...mine.places.filter((p) => p.kind === 'deck'));
    places.push(...mine.places.filter((p) => p.kind === 'unhoused'));
    return {
      id: `${row.setKey}:${row.num}`,
      setKey: row.setKey,
      base: row.base,
      num: row.num,
      name: card?.name ?? `#${row.base}`,
      ...(card?.subtitle && { subtitle: card.subtitle }),
      variant: row.variant,
      printing: exactLabel(
        { num: row.num, variant: row.variant },
        set?.exactByBase.get(row.base) ?? [],
      ),
      count: row.count,
      places,
      keepOut: Boolean(row.keepOut),
      toConfirm: !row.checked && unconfirmed.has(`${row.setKey}:${row.base}:${row.variant}`),
      ...(card?.type && { type: card.type }),
      ...(card?.cost !== undefined && { cost: card.cost }),
      aspects: card?.aspects ?? [],
      ...(card?.rarity && { rarity: card.rarity }),
    };
  });
}

export type SortKey =
  | 'card'
  | 'set'
  | 'number'
  | 'printing'
  | 'copies'
  | 'where'
  | 'type'
  | 'cost'
  | 'aspects'
  | 'rarity';

export type Sort = { key: SortKey; dir: 'asc' | 'desc' };

const RARITIES = ['Common', 'Uncommon', 'Rare', 'Legendary', 'Special'];

/** Where a row's copies mostly are, for sorting: the binder first, then bulk, decks, unhoused. */
const PLACE_RANK: Record<PlaceKind, number> = { binder: 0, bulk: 1, deck: 2, unhoused: 3 };

/**
 * The rows in the order asked for. Ties keep the order they came in (catalog order), and a
 * missing value (a card with no cost, say) always sorts last, whichever way it runs.
 */
export function sortAllRows(
  rows: readonly AllRow[],
  sort: Sort | null,
  setOrder: readonly SetKey[],
): AllRow[] {
  if (!sort) return [...rows];
  const sign = sort.dir === 'asc' ? 1 : -1;
  const text = (v: string | undefined) => v?.toLowerCase();
  const setRank = (key: SetKey) => {
    const i = setOrder.indexOf(key);
    return i === -1 ? setOrder.length : i;
  };
  const value = (row: AllRow): string | number | undefined => {
    switch (sort.key) {
      case 'card':
        return text(row.name);
      case 'set':
        return setRank(row.setKey);
      case 'number':
        return row.base;
      case 'printing':
        return variantOrder(row.variant);
      case 'copies':
        return row.count;
      case 'where':
        return Math.min(...row.places.map((p) => PLACE_RANK[p.kind]));
      case 'type':
        return text(row.type);
      case 'cost':
        return row.cost;
      case 'aspects':
        return row.aspects.length ? row.aspects.join(' ').toLowerCase() : undefined;
      case 'rarity': {
        const i = row.rarity ? RARITIES.indexOf(row.rarity) : -1;
        return i === -1 ? undefined : i;
      }
    }
  };
  return rows
    .map((row, index) => ({ row, index, v: value(row) }))
    .sort((a, b) => {
      if (a.v === undefined || b.v === undefined) {
        return a.v === b.v ? a.index - b.index : a.v === undefined ? 1 : -1;
      }
      const order =
        typeof a.v === 'string' ? a.v.localeCompare(b.v as string) : a.v - (b.v as number);
      return sign * order || a.index - b.index;
    })
    .map((x) => x.row);
}

export type AllFilter = {
  query: string;
  /** Sets to leave out. */
  hiddenSets: readonly SetKey[];
  /** Show only printings with copies in at least one of these places. Empty: every printing. */
  places: readonly PlaceKind[];
  /** The Aspect, Rarity and Type chips. */
  chips?: Filters;
  /** Only these printings; empty lets every one through. */
  variants?: readonly OwnedPrinting['variant'][];
  /** Only these amounts; empty lets every amount through. */
  copies?: readonly CopyBand[];
  /** Only printings with every one of these flags. */
  flags?: readonly RowFlag[];
};

/** How many copies of a printing: one, two, three, or more than a playset. */
export type CopyBand = '1' | '2' | '3' | 'more';
export type RowFlag = 'noDecks' | 'toConfirm';

export const copyBand = (count: number): CopyBand =>
  count > 3 ? 'more' : (String(count) as CopyBand);

export function filterAllRows(rows: readonly AllRow[], filter: AllFilter): AllRow[] {
  const q = filter.query.trim().toLowerCase();
  return rows.filter((row) => {
    if (filter.hiddenSets.includes(row.setKey)) return false;
    if (filter.places.length > 0 && !row.places.some((p) => filter.places.includes(p.kind))) {
      return false;
    }
    if (filter.chips && !matchesCardTraits(row, filter.chips)) return false;
    if (filter.variants?.length && !filter.variants.includes(row.variant)) return false;
    if (filter.copies?.length && !filter.copies.includes(copyBand(row.count))) return false;
    if (filter.flags?.includes('noDecks') && !row.keepOut) return false;
    if (filter.flags?.includes('toConfirm') && !row.toConfirm) return false;
    if (!q) return true;
    return [row.name, row.subtitle ?? '', row.num, String(row.base), row.printing]
      .join(' ')
      .toLowerCase()
      .includes(q);
  });
}

/** The words for a place, for a chip: "Binder LOF p4 r1 c3 ×1". */
export function placeLabel(place: Place, setKey: SetKey): string {
  switch (place.kind) {
    case 'binder':
      return `Binder ${setKey} p${place.page} r${place.row} c${place.column}`;
    case 'bulk':
      return 'Bulk box';
    case 'deck':
      return `Deck ${place.name || '(unnamed)'}`;
    case 'unhoused':
      return 'Needs a home';
  }
}
