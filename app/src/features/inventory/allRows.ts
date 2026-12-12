import type { OwnedPrinting } from '~/data/db';
import { VARIANTS, exactLabel, type LoadedSet } from '~/domain/catalog';
import { binderLayout } from '~/domain/binder';
import { cardKey, deckHoldings } from '~/domain/deckBuild';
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
};

type Source = Pick<
  OwnedPrinting,
  'setKey' | 'base' | 'num' | 'variant' | 'count' | 'bulk' | 'unhoused'
> & { /** Marked as never to go into a deck. */ keepOut?: boolean };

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
    };
  });
}

export type AllFilter = {
  query: string;
  /** Sets to leave out. */
  hiddenSets: readonly SetKey[];
  /** Show only printings with copies in at least one of these places. Empty: every printing. */
  places: readonly PlaceKind[];
};

export function filterAllRows(rows: readonly AllRow[], filter: AllFilter): AllRow[] {
  const q = filter.query.trim().toLowerCase();
  return rows.filter((row) => {
    if (filter.hiddenSets.includes(row.setKey)) return false;
    if (filter.places.length > 0 && !row.places.some((p) => filter.places.includes(p.kind))) {
      return false;
    }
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
