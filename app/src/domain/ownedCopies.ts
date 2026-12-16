import type { VariantSlug } from './catalog';
import type { LedgerHome } from './ledgerDerive';
import type { SetKey } from './types';

/** The part of a ledger row this needs; `unverified` rows are deck copies nobody owns. */
export type CopyRow = {
  setKey: SetKey;
  num: string;
  variant: VariantSlug;
  home: LedgerHome;
  count: number;
  unverified?: true;
};

export type CopyPlace = { label: string; count: number };

export type PrintingCopies = {
  setKey: SetKey;
  num: string;
  variant: VariantSlug;
  count: number;
  /** Binder, bulk box, waiting to be put away, then each deck, in that order. */
  places: CopyPlace[];
};

export type CardCopies = { total: number; printings: PrintingCopies[] };

const FIXED_PLACES: Partial<Record<LedgerHome, { label: string; rank: number }>> = {
  binder: { label: 'Binder', rank: 0 },
  bulk: { label: 'Bulk box', rank: 1 },
  unhoused: { label: 'Waiting to be put away', rank: 2 },
};

function placeOf(home: LedgerHome, deckNames: ReadonlyMap<string, string>) {
  const fixed = FIXED_PLACES[home];
  if (fixed) return fixed;
  const [, id = '', side = 'main'] = home.split(':');
  const name = deckNames.get(id) ?? 'A deck';
  return { label: side === 'side' ? `${name} (sideboard)` : name, rank: 3 };
}

/**
 * Where the copies of one card are, per exact printing: how many sit in the binder, the
 * bulk box, each deck, or are waiting to be put away. `setOrder` lists the sets in the
 * order printings should appear (unlisted sets last).
 */
export function summariseCopies(
  rows: readonly CopyRow[],
  deckNames: ReadonlyMap<string, string>,
  setOrder: readonly SetKey[] = [],
): CardCopies {
  const byPrinting = new Map<string, PrintingCopies & { ranks: Map<string, number> }>();
  for (const row of rows) {
    if (row.unverified || row.count <= 0) continue;
    const id = `${row.setKey}:${row.num}`;
    let printing = byPrinting.get(id);
    if (!printing) {
      printing = {
        setKey: row.setKey,
        num: row.num,
        variant: row.variant,
        count: 0,
        places: [],
        ranks: new Map(),
      };
      byPrinting.set(id, printing);
    }
    const { label, rank } = placeOf(row.home, deckNames);
    printing.count += row.count;
    const seen = printing.places.find((p) => p.label === label);
    if (seen) seen.count += row.count;
    else {
      printing.places.push({ label, count: row.count });
      printing.ranks.set(label, rank);
    }
  }

  const position = (setKey: SetKey) => {
    const at = setOrder.indexOf(setKey);
    return at < 0 ? setOrder.length : at;
  };
  const printings = [...byPrinting.values()]
    .map(({ ranks, ...printing }) => ({
      ...printing,
      places: [...printing.places].sort(
        (a, b) => ranks.get(a.label)! - ranks.get(b.label)! || a.label.localeCompare(b.label),
      ),
    }))
    .sort(
      (a, b) =>
        position(a.setKey) - position(b.setKey) ||
        a.setKey.localeCompare(b.setKey) ||
        a.num.localeCompare(b.num),
    );
  return { total: printings.reduce((sum, p) => sum + p.count, 0), printings };
}
