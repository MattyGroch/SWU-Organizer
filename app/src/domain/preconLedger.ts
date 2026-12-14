import { lentFromPrecon, parseCardKey, requiredCounts } from './deckBuild';
import type { DeckCardRef } from './deckContents';
import { withPrecons, type DeckLibrary, type SavedDeck } from './decks';
import type { PreconCatalogEntry } from './precons';
import type { SetKey } from './types';

/** Where a precon's copies of a card are filed in `owned`: its first Normal printing. */
export type FirstPrinting = (setKey: SetKey, base: number) => string | undefined;

/**
 * The printing precon copies are filed under: the card's own number if that is a Normal
 * printing, else its first Normal one. Exact printing numbers inside a precon are not
 * tracked (IBH prints identical cards under several numbers).
 */
export function firstNormalPrinting(
  base: number,
  printings: readonly { num: string; variant: string }[],
): string | undefined {
  const normal = printings.filter((p) => p.variant === 'normal');
  return (normal.find((p) => p.num === String(base)) ?? normal[0])?.num;
}

/** Copies to add to one `owned` row. Always the Normal printing. */
export type OwnedAdd = { setKey: SetKey; base: number; num: string; count: number };

export type PreconBackfill = {
  /** The stored library after the move: precons as real built decks, loans as ordinary pulls. */
  library: DeckLibrary;
  /** What to add to `owned`: every copy of every unmigrated owned precon's list. */
  ownedAdds: OwnedAdd[];
  /** Per precon, for the preview. */
  precons: { key: string; label: string; cards: number; lent: number }[];
  /** Cards whose set has no such card or printing; nothing is added for them. */
  unresolved: string[];
  /** Precons ticked more than once; only one copy is migrated. */
  extraCopies: { key: string; copies: number }[];
};

function addRef(
  refs: DeckCardRef[],
  setKey: SetKey,
  baseNumber: number,
  count: number,
): DeckCardRef[] {
  const at = refs.findIndex((r) => r.setKey === setKey && r.baseNumber === baseNumber);
  if (at < 0) return [...refs, { setKey, baseNumber, count, variants: { normal: count } }];
  const have = refs[at]!;
  const variants = have.variants ?? { normal: have.count };
  const next: DeckCardRef = {
    ...have,
    count: have.count + count,
    variants: { ...variants, normal: (variants.normal ?? 0) + count },
  };
  return refs.map((r, i) => (i === at ? next : r));
}

/**
 * Plans the one-time move that makes owned precons real inventory (#305). Pure: it reads the
 * stored library and says what to write, and writes nothing.
 *
 * For each owned precon not yet in the ledger, its whole list (leader, base, main deck and
 * sideboard) is added to `owned` as Normal copies under each card's first printing. The deck
 * then holds the copies that are still in its box (`pulledCards`), and every copy lent to
 * another deck becomes an ordinary pull on that deck, so the loan record goes away. Because
 * the list is added once and held once, binder and bulk counts do not move.
 *
 * Safe to run twice: a precon already marked `inLedger` is skipped.
 */
export function planPreconBackfill(
  stored: DeckLibrary,
  catalog: readonly PreconCatalogEntry[],
  firstPrinting: FirstPrinting,
  now = new Date().toISOString(),
): PreconBackfill {
  // Seen with each owned precon standing in as a deck, which is how loans are read.
  let library = withPrecons(stored, [...catalog]);
  const adds = new Map<string, OwnedAdd>();
  const precons: PreconBackfill['precons'] = [];
  const unresolved: string[] = [];
  const extraCopies: PreconBackfill['extraCopies'] = [];

  for (const entry of catalog) {
    const copies = stored.preconOwnership[entry.key] ?? 0;
    if (copies <= 0) continue;
    const id = `precon:${entry.key}`;
    const standIn = library.customDecks.find((d) => d.id === id);
    if (!standIn || standIn.inLedger) continue;
    if (copies > 1) extraCopies.push({ key: entry.key, copies });

    const list = requiredCounts(standIn, true);
    const lent = lentFromPrecon(library, entry.key);

    let pulled = standIn.pulledCards;
    let cards = 0;
    let lentTotal = 0;
    for (const [key, count] of list) {
      const { setKey, baseNumber } = parseCardKey(key);
      const num = firstPrinting(setKey, baseNumber);
      if (num === undefined) {
        unresolved.push(`${entry.label}: ${key}`);
        continue;
      }
      const at = `${setKey}:${num}`;
      const have = adds.get(at);
      adds.set(at, { setKey, base: baseNumber, num, count: (have?.count ?? 0) + count });
      cards += count;
      const out = Math.min(count, lent.get(key) ?? 0);
      lentTotal += out;
      if (count - out > 0) pulled = addRef(pulled, setKey, baseNumber, count - out);
    }
    precons.push({ key: entry.key, label: entry.label, cards, lent: lentTotal });

    library = {
      ...library,
      customDecks: library.customDecks.map((deck): SavedDeck => {
        if (deck.id === id) {
          return { ...deck, pulledCards: pulled, inLedger: true, createdAt: deck.createdAt || now };
        }
        if (!deck.borrowed?.some((loan) => loan.preconKey === entry.key)) return deck;
        let held = deck.pulledCards;
        for (const loan of deck.borrowed) {
          if (loan.preconKey === entry.key)
            held = addRef(held, loan.setKey, loan.baseNumber, loan.count);
        }
        const rest = deck.borrowed.filter((loan) => loan.preconKey !== entry.key);
        const { borrowed: _borrowed, ...without } = deck;
        return { ...without, pulledCards: held, ...(rest.length > 0 && { borrowed: rest }) };
      }),
    };
  }

  return {
    // Stored form: a precon deck is kept because it now holds its cards.
    library: {
      ...library,
      customDecks: library.customDecks.filter((d) => !d.precon || d.pulledCards.length > 0),
    },
    ownedAdds: [...adds.values()],
    precons,
    unresolved,
    extraCopies,
  };
}
