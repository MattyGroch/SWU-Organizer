import { deckHoldings, inPlace, parseCardKey, type HomeLookup } from './deckBuild';
import type { DeckLibrary } from './decks';
import { addVariants, type VariantCounts } from './ownership';
import type { SetKey } from './types';

/**
 * Prestige printings you could buy for a built deck. Read-only: it only works out what is
 * out there and what it would cost; nothing in the collection changes.
 *
 * A copy is a candidate when the deck holds it in a lesser printing than Prestige.
 * Prestige Serialized is never offered (a pack-pull luck item, and it never goes into a
 * deck). Copies the binder already holds as a Prestige or Prestige Foil are left out: those
 * are Bling Potential swaps, not purchases.
 */

/** Market price of a card's Prestige and Prestige Foil printings, when it has them. */
export type PrestigePrices = { prestige?: number; prestigeFoil?: number };
export type PrestigePriceLookup = (
  setKey: SetKey,
  baseNumber: number,
) => PrestigePrices | undefined;

export type PrestigeBuy = {
  setKey: SetKey;
  baseNumber: number;
  /** Copies in the deck that could be a Prestige, one purchase each. */
  count: number;
  prestige?: number;
  prestigeFoil?: number;
};

export type DeckPrestige = {
  rows: PrestigeBuy[];
  /** Copies across all rows. */
  copies: number;
  /** Cost to buy every copy as a Prestige; copies with no listed price are left out. */
  prestigeTotal: number;
  prestigeFoilTotal: number;
};

const ABOVE_PRESTIGE = new Set(['prestige', 'prestige-foil', 'prestige-serialized', 'showcase']);

/** Copies of `counts` in a printing lesser than Prestige. */
function lesser(counts: VariantCounts): number {
  return Object.entries(counts).reduce(
    (sum, [variant, n]) => sum + (ABOVE_PRESTIGE.has(variant) ? 0 : (n ?? 0)),
    0,
  );
}

export function libraryPrestige(
  library: DeckLibrary,
  homes: HomeLookup,
  prices: PrestigePriceLookup,
): Map<string, DeckPrestige> {
  const pocketOf = inPlace(homes, library);
  const holdings = deckHoldings(library);
  const out = new Map<string, DeckPrestige>();

  for (const deck of library.customDecks) {
    const held = holdings.get(deck.id);
    if (!held || !deck.constructed) continue;
    const rows: PrestigeBuy[] = [];
    for (const [key, inDeck] of held) {
      const { setKey, baseNumber } = parseCardKey(key);
      const price = prices(setKey, baseNumber);
      if (!price || (price.prestige === undefined && price.prestigeFoil === undefined)) continue;
      const weak = lesser(addVariants(inDeck.binder, inDeck.bulk));
      const pocket = pocketOf(setKey, baseNumber).binder;
      const inBinder = (pocket.prestige ?? 0) + (pocket['prestige-foil'] ?? 0);
      const count = Math.max(0, weak - inBinder);
      if (count > 0) rows.push({ setKey, baseNumber, count, ...price });
    }
    if (rows.length === 0) continue;
    // Cheapest to upgrade first.
    rows.sort(
      (a, b) =>
        (a.prestige ?? a.prestigeFoil ?? 0) - (b.prestige ?? b.prestigeFoil ?? 0) ||
        a.setKey.localeCompare(b.setKey) ||
        a.baseNumber - b.baseNumber,
    );
    out.set(deck.id, {
      rows,
      copies: rows.reduce((sum, r) => sum + r.count, 0),
      prestigeTotal: rows.reduce((sum, r) => sum + r.count * (r.prestige ?? 0), 0),
      prestigeFoilTotal: rows.reduce((sum, r) => sum + r.count * (r.prestigeFoil ?? 0), 0),
    });
  }
  return out;
}
