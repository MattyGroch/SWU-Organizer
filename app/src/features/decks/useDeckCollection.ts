import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo } from 'react';

import { db } from '~/data/db';
import type { LoadedSet } from '~/domain/catalog';
import { available, type HomeLookup, type OwnedLookup } from '~/domain/deckBuild';
import type { DeckLookupSet } from '~/domain/decklist';
import type { PrestigePriceLookup } from '~/domain/deckPrestige';
import type { DeckLibrary } from '~/domain/decks';
import {
  pullableHomes,
  indexOwnership,
  NO_HOMES,
  quotaForCard,
  type OwnedCounts,
} from '~/domain/ownership';
import type { SetKey } from '~/domain/types';

export type OwnershipBySet = Map<SetKey, ReadonlyMap<number, OwnedCounts>>;

/** Every owned row, indexed per set. Decks span the whole collection, not one set. */
export function useOwnershipBySet(): OwnershipBySet {
  const rows = useLiveQuery(() => db.owned.toArray(), []);
  return useMemo(() => {
    const bySet: OwnershipBySet = new Map();
    if (!rows) return bySet;
    const grouped = new Map<SetKey, typeof rows>();
    for (const row of rows) {
      const list = grouped.get(row.setKey) ?? [];
      list.push(row);
      grouped.set(row.setKey, list);
    }
    for (const [setKey, setRows] of grouped) bySet.set(setKey, indexOwnership(setRows));
    return bySet;
  }, [rows]);
}

/** The lookups every deck view needs, over the catalog, the collection and the decks. */
export function useDeckCollection(
  sets: Map<SetKey, LoadedSet>,
  binderOwnership: OwnershipBySet,
  library: DeckLibrary,
) {
  const lookup = useMemo<Map<SetKey, DeckLookupSet>>(() => {
    const map = new Map<SetKey, DeckLookupSet>();
    for (const [setKey, set] of sets) {
      map.set(setKey, { byNumber: set.byNumber, baseCards: set.baseCards });
    }
    return map;
  }, [sets]);
  const setOrder = useMemo(() => [...sets.keys()], [sets]);

  /**
   * Copies you can build with: the whole collection, bulk box and cards already in built
   * decks included. Precons are left out on purpose — they stay sealed, so their cards are
   * owned but never available to a deck.
   */
  const owned = useMemo<OwnedLookup>(
    () => (setKey, base) => binderOwnership.get(setKey)?.get(base)?.total ?? 0,
    [binderOwnership],
  );
  /** The same, per home and printing — where a deck takes copies from, and returns them. */
  const homes = useMemo<HomeLookup>(
    () => (setKey, base) => {
      const counts = binderOwnership.get(setKey)?.get(base);
      // Printings kept out of decks are never offered to a build.
      return counts ? pullableHomes(counts) : NO_HOMES;
    },
    [binderOwnership],
  );
  /** Copies owned but waiting for a home, such as one taken out of a deck. */
  const unhoused = useMemo<OwnedLookup>(
    () => (setKey, base) => {
      const byVariant = binderOwnership.get(setKey)?.get(base)?.unhousedByVariant;
      return byVariant ? Object.values(byVariant).reduce((sum, n) => sum + (n ?? 0), 0) : 0;
    },
    [binderOwnership],
  );
  /** What a deck could still take: in the binder or the bulk box, not in a deck. */
  const pullable = useMemo<OwnedLookup>(() => {
    const free = available(homes, library);
    return (setKey, base) => {
      const { binder, bulk } = free(setKey, base);
      return binder + bulk;
    };
  }, [homes, library]);
  const quotaOf = useMemo(
    () => (setKey: SetKey, base: number) => {
      const card = sets.get(setKey)?.cardsByBase.get(base);
      return card ? quotaForCard(card) : Infinity;
    },
    [sets],
  );

  /** Prestige and Prestige Foil market prices per card, for the "could buy" list. */
  const prestigePrices = useMemo<PrestigePriceLookup>(
    () => (setKey, base) => {
      const set = sets.get(setKey);
      const printings = set?.printingsByBase.get(base);
      if (!set || !printings) return undefined;
      const priceOf = (variant: string) => {
        const printing = printings.find((p) => p.variant === variant);
        return printing ? set.prices.get(printing.num) : undefined;
      };
      const prestige = priceOf('prestige');
      const prestigeFoil = priceOf('prestige-foil');
      if (prestige === undefined && prestigeFoil === undefined) return undefined;
      return {
        ...(prestige !== undefined && { prestige }),
        ...(prestigeFoil !== undefined && { prestigeFoil }),
      };
    },
    [sets],
  );

  return { lookup, setOrder, owned, homes, unhoused, pullable, quotaOf, prestigePrices };
}
