import { describe, expect, it } from 'vitest';

import type { HomeLookup } from './deckBuild';
import { libraryPrestige } from './deckPrestige';
import type { DeckLibrary, SavedDeck } from './decks';
import type { VariantCounts } from './ownership';

const ref = (baseNumber: number, count: number, variants?: VariantCounts) => ({
  setKey: 'SOR',
  baseNumber,
  count,
  ...(variants && { variants }),
});

const deck = (pulled: ReturnType<typeof ref>[], built = true): SavedDeck => ({
  id: 'a',
  name: 'A',
  createdAt: '',
  updatedAt: '',
  physical: false,
  copies: 1,
  sourceText: '',
  constructed: built,
  pulledCards: pulled,
  leader: ref(1, 1),
  base: ref(19, 1),
  mainDeck: [ref(33, 3)],
  sideboard: [],
});

const library = (d: SavedDeck): DeckLibrary => ({ customDecks: [d], preconOwnership: {} });
// Everything is owned in the deck's box; the binder holds nothing extra unless given.
const homes =
  (binder: Record<number, VariantCounts> = {}): HomeLookup =>
  (_set, base) => ({ binder: binder[base] ?? {}, bulk: {} });
const prices = (_set: string, base: number) =>
  base === 33 ? { prestige: 2, prestigeFoil: 5 } : undefined;

describe('libraryPrestige', () => {
  it('counts each lesser copy once, and totals Prestige and Prestige Foil', () => {
    const d = deck([ref(33, 3, { normal: 3 })]);
    const out = libraryPrestige(library(d), homes({ 33: { normal: 3 } }), prices).get('a')!;
    expect(out.rows).toEqual([
      { setKey: 'SOR', baseNumber: 33, count: 3, prestige: 2, prestigeFoil: 5 },
    ]);
    expect(out).toMatchObject({ copies: 3, prestigeTotal: 6, prestigeFoilTotal: 15 });
  });

  it('skips copies that are already Prestige, and cards with no Prestige', () => {
    const d = deck([ref(33, 3, { normal: 1, prestige: 1, 'prestige-foil': 1 }), ref(1, 1)]);
    const out = libraryPrestige(
      library(d),
      homes({ 33: { normal: 1, prestige: 1, 'prestige-foil': 1 } }),
      prices,
    ).get('a')!;
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]).toMatchObject({ baseNumber: 33, count: 1 });
  });

  it('leaves out copies the binder already holds as Prestige: those are swaps', () => {
    const d = deck([ref(33, 3, { normal: 3 })]);
    // Binder pocket has one Prestige at home, free to swap in.
    const out = libraryPrestige(library(d), homes({ 33: { normal: 3, prestige: 1 } }), prices).get(
      'a',
    )!;
    expect(out.rows[0]).toMatchObject({ count: 2 });
  });

  it('ignores a deck that is not built', () => {
    const d = deck([ref(33, 3, { normal: 3 })], false);
    expect(libraryPrestige(library(d), homes(), prices).size).toBe(0);
  });
});
