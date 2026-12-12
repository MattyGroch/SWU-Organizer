import { VARIANTS, variantLabel, type LoadedSet, type VariantSlug } from '~/domain/catalog';
import type { OwnedPrinting } from '~/data/db';
import { cardKey, heldByHome, parseCardKey } from '~/domain/deckBuild';
import type { DeckLibrary } from '~/domain/decks';
import {
  NO_HOMES,
  addVariants,
  subtractVariants,
  sumVariants,
  type VariantCounts,
} from '~/domain/ownership';
import type { SetKey } from '~/domain/types';

export type BulkRow = {
  setKey: SetKey;
  base: number;
  name: string;
  subtitle?: string;
  type?: string;
  rarity?: string;
  aspects: string[];
  /** Printings physically in the box. */
  inBox: VariantCounts;
  boxCount: number;
  /** Bulk-box copies out in built decks; they come back to the box. */
  inDecks: number;
  /** Market value of the copies in the box, each printing at its own price. */
  value: number;
  /** Copies in the box with no price (a promo alternate, a card the feed lacks): not in `value`. */
  unpriced: number;
};

/**
 * One row per card with copies whose home is the bulk box, in {@link compareBulkRows}
 * order — the box is one unsorted pile, so the list is the only index it has.
 */
export function buildBulkRows(
  owned: readonly (Pick<OwnedPrinting, 'setKey' | 'base' | 'variant' | 'count' | 'bulk'> & {
    num?: string;
  })[],
  library: DeckLibrary,
  sets: ReadonlyMap<SetKey, LoadedSet>,
  setOrder: readonly SetKey[],
): BulkRow[] {
  const homes = new Map<string, VariantCounts>();
  /** The box's copies by exact printing, so a promo is priced at its own number. */
  const nums = new Map<string, { num: string; variant: VariantSlug; count: number }[]>();
  for (const row of owned) {
    const bulk = Math.min(row.bulk ?? 0, row.count);
    if (bulk <= 0) continue;
    const key = cardKey(row.setKey, row.base);
    homes.set(key, addVariants(homes.get(key) ?? {}, { [row.variant]: bulk }));
    if (row.num !== undefined) {
      nums.set(key, [
        ...(nums.get(key) ?? []),
        { num: row.num, variant: row.variant, count: bulk },
      ]);
    }
  }

  const held = heldByHome(library);
  const rows: BulkRow[] = [];
  for (const [key, bulk] of homes) {
    const { setKey, baseNumber: base } = parseCardKey(key);
    const out = (held.get(key) ?? NO_HOMES).bulk;
    const inBox = subtractVariants(bulk, out);
    const set = sets.get(setKey);
    const card = set?.cardsByBase.get(base);
    const exact = nums.get(key);
    // Decks hold copies by variant, not promo number: what they hold comes off the first.
    const inBoxByNum = exact && withoutHeld(exact, out);
    const { value, unpriced } = inBoxByNum
      ? boxValueByNum(inBoxByNum, set?.prices)
      : boxValue(inBox, set?.printingsByBase.get(base), set?.prices);
    rows.push({
      setKey,
      base,
      name: card?.name ?? `#${base}`,
      ...(card?.subtitle && { subtitle: card.subtitle }),
      ...(card?.type && { type: card.type }),
      ...(card?.rarity && { rarity: card.rarity }),
      aspects: card?.aspects ?? [],
      inBox,
      boxCount: sumVariants(inBox),
      inDecks: Math.min(sumVariants(out), sumVariants(bulk)),
      value,
      unpriced,
    });
  }

  return rows.sort(compareBulkRows(setOrder));
}

/** The box's copies by printing, less what built decks hold of each variant. */
function withoutHeld(
  copies: readonly { num: string; variant: VariantSlug; count: number }[],
  held: VariantCounts,
): { num: string; count: number }[] {
  const left = { ...held };
  return copies.map(({ num, variant, count }) => {
    const take = Math.min(count, left[variant] ?? 0);
    left[variant] = (left[variant] ?? 0) - take;
    return { num, count: count - take };
  });
}

/** `boxValue` for copies that say which exact printing they are (a card's several promos). */
export function boxValueByNum(
  copies: readonly { num: string; count: number }[],
  prices: ReadonlyMap<string, number> | undefined,
): { value: number; unpriced: number } {
  let value = 0;
  let unpriced = 0;
  for (const { num, count } of copies) {
    if (count <= 0) continue;
    const price = prices?.get(num);
    if (price === undefined) unpriced += count;
    else value += count * price;
  }
  return { value, unpriced };
}

/**
 * What the copies in the box are worth: each printing at its own price. Copies of a printing
 * the price feed doesn't list are counted apart, not as $0, so a total never hides them.
 */
export function boxValue(
  inBox: VariantCounts,
  printings: readonly { num: string; variant: VariantSlug }[] | undefined,
  prices: ReadonlyMap<string, number> | undefined,
): { value: number; unpriced: number } {
  let value = 0;
  let unpriced = 0;
  for (const variant of VARIANTS) {
    const count = inBox[variant] ?? 0;
    if (count <= 0) continue;
    const num = printings?.find((p) => p.variant === variant)?.num;
    const price = num === undefined ? undefined : prices?.get(num);
    if (price === undefined) unpriced += count;
    else value += count * price;
  }
  return { value, unpriced };
}

/** The money in a set of rows, and how many copies in them have no price. */
export function totalValue(rows: readonly BulkRow[]): { value: number; unpriced: number } {
  return rows.reduce(
    (sum, row) => ({ value: sum.value + row.value, unpriced: sum.unpriced + row.unpriced }),
    { value: 0, unpriced: 0 },
  );
}

/** Rows ordered by what they're worth, dearest first; ties keep their order. */
export function sortByValue(rows: readonly BulkRow[]): BulkRow[] {
  return [...rows].sort((a, b) => b.value - a.value);
}

/** Vigilance / Command / Aggression / Cunning; Heroism and Villainy are affiliations. */
const PRIMARY_ASPECTS = new Set(['Vigilance', 'Command', 'Aggression', 'Cunning']);

/** The bulk list's sections, in display order. */
export const BULK_SECTIONS = [
  { key: 'leaders', label: 'Leaders' },
  { key: 'bases', label: 'Bases' },
  { key: 'legendary', label: 'Legendary' },
  { key: 'rare', label: 'Rare' },
  { key: 'special', label: 'Special' },
  { key: 'common', label: 'Common & Uncommon' },
] as const;

export type BulkSectionKey = (typeof BULK_SECTIONS)[number]['key'];

/** Index into {@link BULK_SECTIONS}. */
function section(row: BulkRow): number {
  if (row.type === 'Leader') return 0;
  if (row.type === 'Base') return 1;
  switch (row.rarity) {
    case 'Legendary':
      return 2;
    case 'Rare':
      return 3;
    case 'Special':
      return 4;
    default:
      return 5;
  }
}

/**
 * The one rarity every card in a section shares, where there is one. Leaders and bases
 * come in any rarity, and "Common & Uncommon" is two, so those have none.
 */
export function sectionRarity(key: BulkSectionKey): 'Legendary' | 'Rare' | 'Special' | undefined {
  switch (key) {
    case 'legendary':
      return 'Legendary';
    case 'rare':
      return 'Rare';
    case 'special':
      return 'Special';
    default:
      return undefined;
  }
}

export type BulkSection = {
  key: BulkSectionKey;
  label: string;
  rows: BulkRow[];
};

/** Splits already-sorted rows into their non-empty sections, keeping their order. */
export function groupBulkRows(rows: readonly BulkRow[]): BulkSection[] {
  const sections: BulkSection[] = BULK_SECTIONS.map((s) => ({ ...s, rows: [] }));
  for (const row of rows) sections[section(row)]?.rows.push(row);
  return sections.filter((s) => s.rows.length > 0);
}

/**
 * Where a leader or base sits within its set: dual-aspect cards first, then single-aspect,
 * then those with no primary aspect; alphabetical by first aspect within each, then
 * Villainy before Heroism, as the sets number them (a card with both or neither between).
 */
function aspectKey(row: BulkRow): [number, string, number] {
  const primaries = [...new Set(row.aspects.filter((a) => PRIMARY_ASPECTS.has(a)))];
  const villain = row.aspects.includes('Villainy');
  const hero = row.aspects.includes('Heroism');
  const affiliation = villain === hero ? 1 : villain ? 0 : 2;
  const group = Math.min(2, 2 - primaries.length);
  return [group, primaries[0] ?? '', affiliation];
}

/**
 * Sections first (see {@link section}), then set in release order (oldest first). Leaders
 * and bases then sort by aspect; everything else by card number.
 */
export function compareBulkRows(setOrder: readonly SetKey[]): (a: BulkRow, b: BulkRow) => number {
  const rank = (setKey: SetKey) => {
    const i = setOrder.indexOf(setKey);
    return i < 0 ? setOrder.length : i;
  };
  return (a, b) => {
    const bySection = section(a) - section(b);
    if (bySection) return bySection;
    const bySet = rank(a.setKey) - rank(b.setKey);
    if (bySet) return bySet;
    if (section(a) <= 1) {
      const [aGroup, aAspect, aSide] = aspectKey(a);
      const [bGroup, bAspect, bSide] = aspectKey(b);
      const byAspect = aGroup - bGroup || aAspect.localeCompare(bAspect) || aSide - bSide;
      if (byAspect) return byAspect;
    }
    return a.base - b.base;
  };
}

/** "3 Normal · 1 Hyperspace". */
export function printingsLabel(printings: VariantCounts): string {
  return VARIANTS.filter((v) => (printings[v] ?? 0) > 0)
    .map((v) => `${printings[v]} ${variantLabel(v)}`)
    .join(' · ');
}

export function matchesBulkSearch(row: BulkRow, query: string): boolean {
  const text = query.trim().toLowerCase();
  if (!text) return true;
  return `${row.name} ${row.subtitle ?? ''} ${row.setKey} ${row.base}`.toLowerCase().includes(text);
}
