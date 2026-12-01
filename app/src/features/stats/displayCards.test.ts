import { describe, expect, it } from 'vitest';

import type { CatalogCard, LoadedSet } from '~/domain/catalog';
import type { OwnedCounts } from '~/domain/ownership';
import type { SetKey } from '~/domain/types';

import { displayCards } from './collectionStats';

const SET = 'SOR' as SetKey;
const card = (base: number, name: string): CatalogCard => ({
  base,
  name,
  aspects: [],
  printings: [
    { num: `${base}`, variant: 'normal' },
    { num: `${base}H`, variant: 'hyperspace-foil' },
    { num: `P${base}`, variant: 'promo', aliases: [`G${base}`] },
    { num: `P${base}F`, variant: 'promo-foil', aliases: [`G${base}F`] },
  ],
});
const cards = [card(1, 'Cheap'), card(2, 'Dear'), card(3, 'Unpriced')];
const set = {
  setKey: SET,
  cardsByBase: new Map(cards.map((c) => [c.base, c])),
  prices: new Map([
    ['1', 0.1],
    ['1H', 5],
    ['2', 40],
    ['2H', 2],
    ['P1F', 99],
    ['P2', 1],
  ]),
} as unknown as LoadedSet;

const owned = (byVariant: OwnedCounts['byVariant']): OwnedCounts => ({
  total: Object.values(byVariant).reduce((a, b) => a + (b ?? 0), 0),
  byVariant,
});

describe('displayCards', () => {
  const ownership = new Map([
    [
      SET,
      new Map([
        [1, owned({ normal: 3, 'hyperspace-foil': 1, 'promo-foil': 1 })],
        [2, owned({ normal: 1 })],
        [3, owned({ normal: 9 })],
      ]),
    ],
  ]);

  it('ranks owned printings by price per copy, one entry per printing', () => {
    const out = displayCards([set], ownership, 8);
    expect(out.map((d) => [d.card.name, d.printing.variant])).toEqual([
      ['Dear', 'normal'],
      ['Cheap', 'hyperspace-foil'],
      ['Cheap', 'normal'],
    ]);
  });

  it('leaves out a promo with several numbers when no promo is chosen', () => {
    const out = displayCards([set], ownership, 8);
    expect(out.some((d) => d.printing.variant === 'promo-foil')).toBe(false);
  });

  it('uses the binder promo choice for the art and the price of that number', () => {
    const out = displayCards([set], ownership, 8, { 'SOR:1': 'P1' });
    const promo = out.find((d) => d.printing.variant === 'promo-foil');
    expect(promo).toMatchObject({ promoArt: 'P1', price: 99 });
    expect(out[0]).toBe(promo);
  });

  it('shows a chosen promo with no price after the ranked cards', () => {
    const out = displayCards([set], ownership, 1, { 'SOR:1': 'G1' });
    expect(out.map((d) => d.printing.variant)).toEqual(['normal', 'promo-foil']);
    expect(out[1]).toMatchObject({ promoArt: 'G1', price: undefined });
  });

  it('ignores a choice that is not one of the card promos', () => {
    const out = displayCards([set], ownership, 8, { 'SOR:1': 'nope' });
    expect(out.some((d) => d.printing.variant === 'promo-foil')).toBe(false);
  });

  it('caps the list and skips printings you do not own', () => {
    expect(displayCards([set], ownership, 1)).toHaveLength(1);
    expect(displayCards([set], new Map(), 8)).toEqual([]);
  });
});
