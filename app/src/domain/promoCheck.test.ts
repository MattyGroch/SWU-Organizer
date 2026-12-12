import { describe, expect, it } from 'vitest';

import { parseSetCatalog, toLoadedSet } from '~/domain/catalog';

import { promoGroups } from './promoCheck';

const lof = toLoadedSet(
  parseSetCatalog({
    setKey: 'LOF',
    label: 'LOF',
    cards: [
      {
        base: 39,
        name: 'Darth Sidious',
        type: 'Unit',
        aspects: [],
        printings: [
          { num: '039', variant: 'normal' },
          { num: 'P25-95', variant: 'promo', aliases: ['G25-2'] },
          { num: 'P25-95F', variant: 'promo-foil', aliases: ['G25-2F'] },
        ],
      },
      {
        base: 40,
        name: 'Lone Promo',
        type: 'Unit',
        aspects: [],
        printings: [
          { num: '040', variant: 'normal' },
          { num: 'LOFOP-01', variant: 'promo' },
        ],
      },
    ],
  }),
  new Map(),
);
const sets = new Map([['LOF' as const, lof]]);
const row = (base: number, num: string, variant: 'promo' | 'promo-foil' | 'normal', count = 1) =>
  ({ setKey: 'LOF' as const, base, num, variant, count }) as const;

describe('promoGroups', () => {
  it('groups a card’s copies of one promo variant across its numbers', () => {
    const [group] = promoGroups(
      [row(39, 'P25-95', 'promo', 2), row(39, 'G25-2', 'promo', 1)],
      sets,
    );
    expect(group).toMatchObject({ base: 39, variant: 'promo', total: 3, unchecked: true });
    expect(group!.held).toEqual({ 'P25-95': 2, 'G25-2': 1 });
    expect(group!.options.map((o) => o.num)).toEqual(['P25-95', 'G25-2']);
  });

  it('keeps promo and promo-foil apart, and skips cards with one promo number', () => {
    const groups = promoGroups(
      [row(39, 'P25-95', 'promo'), row(39, 'P25-95F', 'promo-foil'), row(40, 'LOFOP-01', 'promo')],
      sets,
    );
    expect(groups.map((g) => g.variant)).toEqual(['promo', 'promo-foil']);
  });

  it('is only unchecked while some copy was never confirmed', () => {
    const done = promoGroups(
      [
        { ...row(39, 'P25-95', 'promo'), checked: true },
        { ...row(39, 'G25-2', 'promo'), checked: true },
      ],
      sets,
    );
    expect(done[0]!.unchecked).toBe(false);
    const partly = promoGroups(
      [{ ...row(39, 'P25-95', 'promo'), checked: true }, row(39, 'G25-2', 'promo')],
      sets,
    );
    expect(partly[0]!.unchecked).toBe(true);
  });

  it('ignores normal printings and empty rows', () => {
    expect(promoGroups([row(39, '039', 'normal'), row(39, 'P25-95', 'promo', 0)], sets)).toEqual(
      [],
    );
  });
});
