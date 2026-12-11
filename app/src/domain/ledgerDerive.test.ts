import { describe, expect, it } from 'vitest';

import type { DeckLibrary, SavedDeck } from './decks';
import {
  deriveLedger,
  findDrift,
  ledgerTotals,
  type LedgerEntry,
  type OwnedForLedger,
} from './ledgerDerive';

const ref = (baseNumber: number, count = 1) => ({ setKey: 'SOR', baseNumber, count });
const deck = (id: string, pulledCards: SavedDeck['pulledCards'], extra: Partial<SavedDeck> = {}) =>
  ({
    id,
    name: id.toUpperCase(),
    constructed: true,
    pulledCards,
    leader: ref(1),
    base: ref(2),
    mainDeck: [],
    sideboard: [],
    ...extra,
  }) as SavedDeck;
const library = (...customDecks: SavedDeck[]): DeckLibrary => ({
  customDecks,
  preconOwnership: {},
});
const owned = (
  base: number,
  variant: OwnedForLedger['variant'],
  count: number,
  bulk?: number,
  num = `${base}${variant}`,
): OwnedForLedger => ({ setKey: 'SOR', base, num, variant, count, ...(bulk && { bulk }) });

const at = (entries: LedgerEntry[], num: string, home: string) =>
  entries.find((e) => e.num === num && e.home === home)?.count ?? 0;

describe('deriveLedger', () => {
  it('splits an owned printing into binder and bulk', () => {
    const { entries } = deriveLedger([owned(5, 'foil', 4, 1)], library());
    expect(at(entries, '5foil', 'binder')).toBe(3);
    expect(at(entries, '5foil', 'bulk')).toBe(1);
  });

  it('gives unhoused copies their own home, apart from the binder and bulk box', () => {
    const rows = [{ ...owned(5, 'foil', 5, 1), unhoused: 2 }];
    const ledger = deriveLedger(rows, library());
    expect(at(ledger.entries, '5foil', 'binder')).toBe(2);
    expect(at(ledger.entries, '5foil', 'bulk')).toBe(1);
    expect(at(ledger.entries, '5foil', 'unhoused')).toBe(2);
    expect(ledgerTotals(rows, ledger)).toMatchObject({ owned: 5, binder: 2, bulk: 1, unhoused: 2 });
    expect(findDrift(rows, library(), ledger)).toEqual([]);
  });

  it('moves what a deck holds out of the binder and into the deck', () => {
    const lib = library(
      deck('a', [{ setKey: 'SOR', baseNumber: 5, count: 2, variants: { foil: 2 } }], {
        mainDeck: [ref(5, 2)],
      }),
    );
    const rows = [owned(5, 'foil', 3)];
    const ledger = deriveLedger(rows, lib);
    expect(at(ledger.entries, '5foil', 'deck:a:main')).toBe(2);
    expect(at(ledger.entries, '5foil', 'binder')).toBe(1);
    expect(findDrift(rows, lib, ledger)).toEqual([]);
    expect(ledgerTotals(rows, ledger)).toMatchObject({ owned: 3, binder: 1, inDecks: 2 });
  });

  it('keeps a deck copy that came from the bulk box out of the bulk box', () => {
    const lib = library(
      deck(
        'a',
        [{ setKey: 'SOR', baseNumber: 5, count: 1, variants: { foil: 1 }, fromBulk: { foil: 1 } }],
        { mainDeck: [ref(5)] },
      ),
    );
    const rows = [owned(5, 'foil', 3, 2)];
    const ledger = deriveLedger(rows, lib);
    expect(at(ledger.entries, '5foil', 'bulk')).toBe(1);
    expect(at(ledger.entries, '5foil', 'binder')).toBe(1);
    expect(findDrift(rows, lib, ledger)).toEqual([]);
  });

  it('flags a deck copy nobody owns as unverified, and does not count it as owned', () => {
    const lib = library(
      deck('a', [{ setKey: 'SOR', baseNumber: 96, count: 2, variants: { 'promo-foil': 2 } }], {
        mainDeck: [ref(96, 2)],
      }),
    );
    const rows = [owned(96, 'promo-foil', 1)];
    const ledger = deriveLedger(rows, lib);
    expect(at(ledger.entries, '96promo-foil', 'deck:a:main')).toBe(1);
    expect(ledger.unverified).toEqual([
      expect.objectContaining({ base: 96, variant: 'promo-foil', count: 1, deckId: 'a' }),
    ]);
    expect(ledgerTotals(rows, ledger)).toMatchObject({ owned: 1, inDecks: 1, unverified: 1 });
  });

  it('treats a deck record with no printings as Normal, and flags it if none are owned', () => {
    const lib = library(deck('a', [{ setKey: 'SOR', baseNumber: 7, count: 1 }]));
    const ledger = deriveLedger([owned(7, 'hyperspace', 1)], lib);
    expect(ledger.unverified).toEqual([
      expect.objectContaining({ base: 7, variant: 'normal', count: 1 }),
    ]);
    expect(at(ledger.entries, '7hyperspace', 'binder')).toBe(1);
  });

  it('puts the weakest copies in the sideboard and the best in the main deck', () => {
    const lib = library(
      deck(
        'a',
        [
          {
            setKey: 'SOR',
            baseNumber: 5,
            count: 3,
            variants: { hyperspace: 1, normal: 2 },
          },
        ],
        { mainDeck: [ref(5, 2)], sideboard: [ref(5, 1)] },
      ),
    );
    const rows = [owned(5, 'hyperspace', 1), owned(5, 'normal', 2)];
    const { entries } = deriveLedger(rows, lib);
    expect(at(entries, '5hyperspace', 'deck:a:main')).toBe(1);
    expect(at(entries, '5normal', 'deck:a:main')).toBe(1);
    expect(at(entries, '5normal', 'deck:a:side')).toBe(1);
  });

  it('has no sideboard entries for a deck without one', () => {
    const lib = library(
      deck('a', [{ setKey: 'SOR', baseNumber: 5, count: 1, variants: { normal: 1 } }], {
        mainDeck: [ref(5)],
      }),
    );
    const { entries } = deriveLedger([owned(5, 'normal', 1)], lib);
    expect(entries.some((e) => e.home.endsWith(':side'))).toBe(false);
  });

  it('skips decks that are not built', () => {
    const lib = library(
      deck('a', [{ setKey: 'SOR', baseNumber: 5, count: 1, variants: { normal: 1 } }], {
        constructed: false,
      }),
    );
    const { entries } = deriveLedger([owned(5, 'normal', 1)], lib);
    expect(entries).toEqual([expect.objectContaining({ home: 'binder', count: 1 })]);
  });

  it('reports when several owned printings share a variant, and uses the first number', () => {
    const lib = library(
      deck('a', [{ setKey: 'SOR', baseNumber: 5, count: 1, variants: { promo: 1 } }], {
        mainDeck: [ref(5)],
      }),
    );
    const rows = [
      owned(5, 'promo', 1, undefined, 'P25-79'),
      owned(5, 'promo', 1, undefined, '1050'),
    ];
    const ledger = deriveLedger(rows, lib);
    expect(ledger.ambiguous).toEqual([
      expect.objectContaining({ variant: 'promo', nums: ['1050', 'P25-79'], deckId: 'a' }),
    ]);
    expect(at(ledger.entries, '1050', 'deck:a:main')).toBe(1);
  });

  it('finds drift where the old derivation counted a copy twice', () => {
    // The deck says its Foil came from the binder, but the only Foil owned is in bulk.
    const lib = library(
      deck('a', [{ setKey: 'SOR', baseNumber: 5, count: 1, variants: { foil: 1 } }], {
        mainDeck: [ref(5)],
      }),
    );
    const rows = [owned(5, 'foil', 1, 1)];
    const ledger = deriveLedger(rows, lib);
    expect(at(ledger.entries, '5foil', 'bulk')).toBe(0);
    expect(findDrift(rows, lib, ledger)).toEqual([
      { setKey: 'SOR', base: 5, variant: 'foil', place: 'bulk', shown: 1, ledger: 0 },
    ]);
  });

  it('keeps every owned copy: homes always add up', () => {
    const lib = library(
      deck('a', [{ setKey: 'SOR', baseNumber: 5, count: 2, variants: { foil: 1, normal: 1 } }], {
        mainDeck: [ref(5, 2)],
      }),
      deck('b', [{ setKey: 'SOR', baseNumber: 5, count: 1, variants: { normal: 1 } }], {
        mainDeck: [ref(5)],
      }),
    );
    const rows = [owned(5, 'foil', 2, 1), owned(5, 'normal', 4, 2), owned(9, 'normal', 1)];
    const totals = ledgerTotals(rows, deriveLedger(rows, lib));
    expect(totals.binder + totals.bulk + totals.inDecks).toBe(totals.owned);
    expect(totals.unverified).toBe(0);
  });
});
