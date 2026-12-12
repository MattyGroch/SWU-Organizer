import { describe, expect, it } from 'vitest';

import type { CatalogCard, LoadedSet } from '~/domain/catalog';
import type { OwnedCounts } from '~/domain/ownership';
import type { SetKey } from '~/domain/types';

import { indexOwnership } from '~/domain/ownership';

import { displayCards } from './collectionStats';

const SET = 'SOR' as SetKey;
const card = (base: number, name: string): CatalogCard => ({
  base,
  name,
  aspects: [],
  printings: [
    { num: `${base}`, variant: 'normal' },
    { num: `${base}H`, variant: 'hyperspace-foil' },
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
        [1, owned({ normal: 3, 'hyperspace-foil': 1 })],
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

  it('caps the list and skips printings you do not own', () => {
    expect(displayCards([set], ownership, 1)).toHaveLength(1);
    expect(displayCards([set], new Map(), 8)).toEqual([]);
  });
});

describe('displayCards with multi-event promos', () => {
  const sidious: CatalogCard = {
    base: 9,
    name: 'Sidious',
    aspects: [],
    printings: [
      { num: 'P25-95', variant: 'promo', aliases: ['G25-2'] },
      { num: 'P25-95F', variant: 'promo-foil', aliases: ['G25-2F'] },
    ],
  };
  const promoSet = {
    setKey: SET,
    cardsByBase: new Map([[9, sidious]]),
    prices: new Map([
      ['P25-95', 48],
      ['P25-95F', 65],
      ['G25-2', 0.5],
      ['G25-2F', 3],
    ]),
  } as unknown as LoadedSet;
  const own = new Map([[SET, new Map([[9, owned({ promo: 1, 'promo-foil': 1 })]])]]);

  it('prices the promo chosen for the binder, foil twin included', () => {
    const out = displayCards([promoSet], own, 8, { [`${SET}:9`]: 'G25-2' });
    expect(out.map((d) => [d.printing.variant, d.price, d.promoNum])).toEqual([
      ['promo-foil', 3, 'G25-2'],
      ['promo', 0.5, 'G25-2'],
    ]);
  });

  it('leaves the promo out when none is chosen, instead of ranking the wrong one', () => {
    expect(displayCards([promoSet], own, 8)).toEqual([]);
  });

  it('ignores a choice that is not one of the promo numbers', () => {
    expect(displayCards([promoSet], own, 8, { [`${SET}:9`]: 'X1-1' })).toEqual([]);
  });

  describe('when the collection says which promo you own', () => {
    const rows = (
      list: Array<{
        num: string;
        variant: 'promo' | 'promo-foil';
        count: number;
        checked?: boolean;
      }>,
    ) => new Map([[SET, indexOwnership(list.map((r) => ({ base: 9, ...r })))]]);

    it('prices each confirmed promo at its own number, not the first one’s', () => {
      const out = displayCards(
        [promoSet],
        rows([
          { num: 'G25-2', variant: 'promo', count: 1, checked: true },
          { num: 'P25-95F', variant: 'promo-foil', count: 1, checked: true },
        ]),
        8,
      );
      expect(out.map((d) => [d.printing.variant, d.price, d.promoNum])).toEqual([
        ['promo-foil', 65, 'P25-95'],
        ['promo', 0.5, 'G25-2'],
      ]);
    });

    it('prices both promos when you own one of each', () => {
      const out = displayCards(
        [promoSet],
        rows([
          { num: 'P25-95', variant: 'promo', count: 1, checked: true },
          { num: 'G25-2', variant: 'promo', count: 2, checked: true },
        ]),
        8,
      );
      expect(out.map((d) => [d.price, d.copies])).toEqual([
        [48, 1],
        [0.5, 2],
      ]);
    });

    it('leaves out a promo nobody has confirmed, rather than ranking it at the first one’s price', () => {
      expect(
        displayCards([promoSet], rows([{ num: 'P25-95', variant: 'promo', count: 1 }]), 8),
      ).toEqual([]);
    });
  });
});
