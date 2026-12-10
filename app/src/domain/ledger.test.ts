import { describe, expect, it } from 'vitest';

import type { DeckLibrary, SavedDeck } from './decks';
import { findOrphans, orphanCount, type LedgerRow } from './ledger';

const deck = (id: string, pulledCards: SavedDeck['pulledCards'], extra: Partial<SavedDeck> = {}) =>
  ({ id, name: id.toUpperCase(), constructed: true, pulledCards, ...extra }) as SavedDeck;
const library = (...customDecks: SavedDeck[]): DeckLibrary => ({
  customDecks,
  preconOwnership: {},
});
const row = (base: number, variant: LedgerRow['variant'], count: number): LedgerRow => ({
  setKey: 'SOR',
  base,
  variant,
  count,
});

describe('findOrphans', () => {
  it('finds nothing when every held copy is owned', () => {
    const lib = library(
      deck('a', [
        { setKey: 'SOR', baseNumber: 5, count: 2, variants: { hyperspace: 1, normal: 1 } },
      ]),
    );
    expect(findOrphans([row(5, 'hyperspace', 1), row(5, 'normal', 3)], lib)).toEqual([]);
  });

  it('flags a copy a deck holds but nobody owns, naming the deck', () => {
    const lib = library(
      deck('a', [{ setKey: 'SOR', baseNumber: 96, count: 1, variants: { 'promo-foil': 1 } }]),
    );
    expect(findOrphans([row(96, 'hyperspace-foil', 1)], lib)).toEqual([
      {
        setKey: 'SOR',
        baseNumber: 96,
        variant: 'promo-foil',
        count: 1,
        deckId: 'a',
        deckName: 'A',
      },
    ]);
  });

  it('treats a ref with no recorded printings as Normal copies', () => {
    const lib = library(deck('a', [{ setKey: 'SOR', baseNumber: 5, count: 3 }]));
    expect(orphanCount(findOrphans([row(5, 'normal', 2)], lib))).toBe(1);
  });

  it('names the later deck when two decks share the owned copies', () => {
    const ref = [{ setKey: 'SOR', baseNumber: 5, count: 2, variants: { normal: 2 } }];
    const found = findOrphans([row(5, 'normal', 3)], library(deck('a', ref), deck('b', ref)));
    expect(found).toMatchObject([{ deckId: 'b', count: 1 }]);
  });

  it('skips unbuilt decks and precons', () => {
    const ref = [{ setKey: 'SOR', baseNumber: 5, count: 1, variants: { normal: 1 } }];
    const lib = library(
      deck('a', ref, { constructed: false }),
      deck('p', ref, { precon: 'sor-x' } as Partial<SavedDeck>),
    );
    expect(findOrphans([], lib)).toEqual([]);
  });
});
