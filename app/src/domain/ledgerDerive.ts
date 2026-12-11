import type { VariantSlug } from './catalog';
import { cardKey, deckHoldings, parseCardKey, requiredCounts } from './deckBuild';
import type { DeckLibrary } from './decks';
import {
  homesOf,
  indexOwnership,
  subtractHomes,
  VALUE_ORDER,
  type Homes,
  type VariantCounts,
} from './ownership';
import type { SetKey } from './types';

/**
 * The master ledger, derived (design: docs/ledger-v3.md).
 *
 * Today's stored truth is "how many of each printing" plus a bulk count, with deck contents
 * in the deck library. This works out, from those, where every copy is: one entry per exact
 * printing per home. Nothing here is stored; it is the dry run for the table that will
 * replace the derivation, and it lets the real data be checked first.
 */

/** Where a copy lives. `unhoused` is owned but waiting to be put away. */
export type LedgerHome =
  'binder' | 'bulk' | 'unhoused' | `deck:${string}:main` | `deck:${string}:side`;

export type OwnedForLedger = {
  setKey: SetKey;
  base: number;
  num: string;
  variant: VariantSlug;
  count: number;
  bulk?: number;
  unhoused?: number;
};

export type LedgerEntry = {
  setKey: SetKey;
  base: number;
  num: string;
  variant: VariantSlug;
  home: LedgerHome;
  count: number;
};

/**
 * Copies a deck holds that the collection has no record of owning. Their printing number is
 * unknown (nobody owns it), so they carry the printing's slug only.
 */
export type UnverifiedEntry = {
  setKey: SetKey;
  base: number;
  variant: VariantSlug;
  home: LedgerHome;
  count: number;
  deckId: string;
  deckName: string;
};

/** A choice made where the old data could not say which exact printing a deck copy is. */
export type AmbiguousChoice = {
  setKey: SetKey;
  base: number;
  variant: VariantSlug;
  /** Every owned printing that shares the slug. */
  nums: string[];
  deckId: string;
};

export type DerivedLedger = {
  entries: LedgerEntry[];
  unverified: UnverifiedEntry[];
  ambiguous: AmbiguousChoice[];
};

type Unit = { num: string | null; variant: VariantSlug; count: number; deckName: string };

const isDeckHome = (home: LedgerHome) => home.startsWith('deck:');

/** Least valuable first, so a deck's sideboard takes the weakest of its copies. */
const WEAKEST_FIRST = [...VALUE_ORDER].reverse();

export function deriveLedger(rows: readonly OwnedForLedger[], library: DeckLibrary): DerivedLedger {
  const byCard = new Map<string, OwnedForLedger[]>();
  for (const row of rows) {
    if (row.count <= 0) continue;
    const key = cardKey(row.setKey, row.base);
    byCard.set(key, [...(byCard.get(key) ?? []), row]);
  }
  for (const list of byCard.values()) list.sort((a, b) => a.num.localeCompare(b.num));

  // What each row still has at home, by place, as decks take copies out of it.
  const left = new Map<OwnedForLedger, { binder: number; bulk: number }>();
  for (const row of [...byCard.values()].flat()) {
    const bulk = Math.min(row.bulk ?? 0, row.count);
    const unhoused = Math.min(row.unhoused ?? 0, row.count - bulk);
    left.set(row, { binder: row.count - bulk - unhoused, bulk });
  }

  const entries = new Map<string, LedgerEntry>();
  const put = (row: OwnedForLedger, home: LedgerHome, count: number) => {
    if (count <= 0) return;
    const id = `${row.setKey}:${row.num}@${home}`;
    const seen = entries.get(id);
    if (seen) seen.count += count;
    else
      entries.set(id, {
        setKey: row.setKey,
        base: row.base,
        num: row.num,
        variant: row.variant,
        home,
        count,
      });
  };

  const unverified: UnverifiedEntry[] = [];
  const ambiguous: AmbiguousChoice[] = [];
  const held = deckHoldings(library);

  for (const deck of library.customDecks) {
    const holdings = held.get(deck.id);
    if (!holdings) continue;
    const main = requiredCounts(deck);
    const everything = requiredCounts(deck, true);

    for (const [key, homes] of holdings) {
      const { setKey, baseNumber } = parseCardKey(key);
      const owned = byCard.get(key) ?? [];
      const units: Unit[] = [];

      const variants = new Set<VariantSlug>([
        ...(Object.keys(homes.binder) as VariantSlug[]),
        ...(Object.keys(homes.bulk) as VariantSlug[]),
      ]);
      for (const variant of variants) {
        const candidates = owned.filter((row) => row.variant === variant);
        if (candidates.length > 1) {
          ambiguous.push({
            setKey,
            base: baseNumber,
            variant,
            nums: candidates.map((row) => row.num),
            deckId: deck.id,
          });
        }
        // The deck's own record of where each copy came from is tried first, then the
        // other place: the copy is held either way, and a deck never takes more than exists.
        for (const [from, other] of [
          ['binder', 'bulk'],
          ['bulk', 'binder'],
        ] as const) {
          let want = homes[from][variant] ?? 0;
          for (const place of [from, other]) {
            for (const row of candidates) {
              if (want <= 0) break;
              const have = left.get(row)!;
              const take = Math.min(have[place], want);
              if (take <= 0) continue;
              have[place] -= take;
              want -= take;
              units.push({ num: row.num, variant, count: take, deckName: deck.name });
            }
          }
          if (want > 0) units.push({ num: null, variant, count: want, deckName: deck.name });
        }
      }

      const total = units.reduce((sum, unit) => sum + unit.count, 0);
      const wantedInMain = main.get(key) ?? 0;
      const wantedInSide = Math.max(0, (everything.get(key) ?? 0) - wantedInMain);
      let side = Math.min(Math.max(0, total - wantedInMain), wantedInSide);
      units.sort((a, b) => WEAKEST_FIRST.indexOf(a.variant) - WEAKEST_FIRST.indexOf(b.variant));

      for (const unit of units) {
        const toSide = Math.min(side, unit.count);
        side -= toSide;
        for (const [n, home] of [
          [unit.count - toSide, `deck:${deck.id}:main`],
          [toSide, `deck:${deck.id}:side`],
        ] as const) {
          if (n <= 0) continue;
          if (unit.num === null) {
            unverified.push({
              setKey,
              base: baseNumber,
              variant: unit.variant,
              home,
              count: n,
              deckId: deck.id,
              deckName: unit.deckName,
            });
          } else {
            const row = owned.find((r) => r.num === unit.num)!;
            put(row, home, n);
          }
        }
      }
    }
  }

  for (const [row, have] of left) {
    put(row, 'binder', have.binder);
    put(row, 'bulk', have.bulk);
    put(
      row,
      'unhoused',
      Math.min(row.unhoused ?? 0, row.count - Math.min(row.bulk ?? 0, row.count)),
    );
  }

  return { entries: [...entries.values()], unverified, ambiguous };
}

export type Totals = {
  owned: number;
  binder: number;
  bulk: number;
  unhoused: number;
  inDecks: number;
  unverified: number;
};

export function ledgerTotals(rows: readonly OwnedForLedger[], ledger: DerivedLedger): Totals {
  const totals: Totals = { owned: 0, binder: 0, bulk: 0, unhoused: 0, inDecks: 0, unverified: 0 };
  for (const row of rows) totals.owned += Math.max(0, row.count);
  for (const entry of ledger.entries) {
    if (entry.home === 'binder') totals.binder += entry.count;
    else if (entry.home === 'bulk') totals.bulk += entry.count;
    else if (entry.home === 'unhoused') totals.unhoused += entry.count;
    else if (isDeckHome(entry.home)) totals.inDecks += entry.count;
  }
  for (const entry of ledger.unverified) totals.unverified += entry.count;
  return totals;
}

/**
 * Where the ledger and today's derivation disagree about a printing's place: the physical
 * binder and bulk copies the app shows now (home less what decks hold, clamped at zero),
 * against what the ledger puts there. Consistent data gives none. The old way could count a
 * copy twice (a deck holds it and the binder still shows it), and this finds those.
 */
export type Drift = {
  setKey: SetKey;
  base: number;
  variant: VariantSlug;
  place: 'binder' | 'bulk';
  shown: number;
  ledger: number;
};

export function findDrift(
  rows: readonly OwnedForLedger[],
  library: DeckLibrary,
  ledger: DerivedLedger,
): Drift[] {
  const heldAll = new Map<string, Homes>();
  for (const holdings of deckHoldings(library).values()) {
    for (const [key, homes] of holdings) {
      const seen = heldAll.get(key);
      heldAll.set(
        key,
        seen
          ? {
              binder: sumInto(seen.binder, homes.binder),
              bulk: sumInto(seen.bulk, homes.bulk),
            }
          : homes,
      );
    }
  }

  const inLedger = new Map<string, number>();
  for (const entry of ledger.entries) {
    if (entry.home !== 'binder' && entry.home !== 'bulk') continue;
    const id = `${cardKey(entry.setKey, entry.base)}|${entry.variant}|${entry.home}`;
    inLedger.set(id, (inLedger.get(id) ?? 0) + entry.count);
  }

  const sets = new Map<SetKey, OwnedForLedger[]>();
  for (const row of rows) sets.set(row.setKey, [...(sets.get(row.setKey) ?? []), row]);

  const drift: Drift[] = [];
  for (const [setKey, setRows] of sets) {
    for (const [base, counts] of indexOwnership(setRows)) {
      const key = cardKey(setKey, base);
      const shown = subtractHomes(homesOf(counts), heldAll.get(key) ?? { binder: {}, bulk: {} });
      for (const variant of Object.keys(counts.byVariant) as VariantSlug[]) {
        for (const place of ['binder', 'bulk'] as const) {
          const a = shown[place][variant] ?? 0;
          const b = inLedger.get(`${key}|${variant}|${place}`) ?? 0;
          if (a !== b) drift.push({ setKey, base, variant, place, shown: a, ledger: b });
        }
      }
    }
  }
  return drift;
}

function sumInto(a: VariantCounts, b: VariantCounts): VariantCounts {
  const out: VariantCounts = { ...a };
  for (const [variant, n] of Object.entries(b) as Array<[VariantSlug, number]>) {
    out[variant] = (out[variant] ?? 0) + n;
  }
  return out;
}
