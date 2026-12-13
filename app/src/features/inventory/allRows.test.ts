import { describe, expect, it } from 'vitest';

import { parseSetCatalog, toLoadedSet } from '~/domain/catalog';
import type { DeckLibrary, SavedDeck } from '~/domain/decks';

import { EMPTY_FILTERS } from '~/features/binder/cardRows';

import { buildAllRows, copyBand, filterAllRows, placeLabel, sortAllRows } from './allRows';

const lof = toLoadedSet(
  parseSetCatalog({
    setKey: 'LOF',
    label: 'LOF',
    cards: [
      {
        base: 39,
        name: 'Darth Sidious',
        subtitle: 'The Phantom Menace',
        type: 'Unit',
        cost: 5,
        rarity: 'Legendary',
        aspects: ['Villainy', 'Command'],
        printings: [
          { num: '039', variant: 'normal' },
          { num: 'P25-95', variant: 'promo', aliases: ['G25-2'] },
        ],
      },
      {
        base: 5,
        name: 'Early Card',
        type: 'Event',
        rarity: 'Common',
        aspects: ['Heroism'],
        printings: [{ num: '005', variant: 'normal' }],
      },
    ],
  }),
  new Map(),
);
const sets = new Map([['LOF' as const, lof]]);
const order = ['LOF' as const];

const deck = (variants: Record<string, number>, fromBulk?: Record<string, number>): SavedDeck => ({
  id: 'd1',
  name: 'Sith',
  createdAt: '',
  updatedAt: '',
  physical: false,
  copies: 1,
  sourceText: '',
  constructed: true,
  pulledCards: [
    {
      setKey: 'LOF',
      baseNumber: 39,
      count: Object.values(variants).reduce((a, b) => a + b, 0),
      variants,
      ...(fromBulk && { fromBulk }),
    },
  ],
  leader: { setKey: 'LOF', baseNumber: 5, count: 1 },
  base: { setKey: 'LOF', baseNumber: 5, count: 1 },
  mainDeck: [],
  sideboard: [],
});
const library = (...decks: SavedDeck[]): DeckLibrary => ({
  customDecks: decks,
  preconOwnership: {},
});
const row = (num: string, variant: string, count: number, extra: object = {}) => ({
  setKey: 'LOF' as const,
  base: 39,
  num,
  variant: variant as 'normal',
  count,
  ...extra,
});

describe('buildAllRows', () => {
  it('lists every owned printing in catalog order, one row per exact printing', () => {
    const rows = buildAllRows(
      [row('P25-95', 'promo', 1), { ...row('005', 'normal', 1), base: 5 }, row('039', 'normal', 2)],
      library(),
      sets,
      order,
    );
    expect(rows.map((r) => [r.base, r.num, r.count])).toEqual([
      [5, '005', 1],
      [39, '039', 2],
      [39, 'P25-95', 1],
    ]);
    expect(rows[1]).toMatchObject({ name: 'Darth Sidious', subtitle: 'The Phantom Menace' });
  });

  it('puts copies in the binder at the card’s page, row and column', () => {
    const [r] = buildAllRows([row('039', 'normal', 2)], library(), sets, order);
    expect(r!.places).toEqual([{ kind: 'binder', page: 4, row: 1, column: 3, count: 2 }]);
    expect(placeLabel(r!.places[0]!, 'LOF')).toBe('Binder LOF p4 r1 c3');
  });

  it('splits one printing across binder, bulk box and waiting for a home', () => {
    const [r] = buildAllRows(
      [row('039', 'normal', 5, { bulk: 2, unhoused: 1 })],
      library(),
      sets,
      order,
    );
    expect(r!.places.map((p) => [p.kind, p.count])).toEqual([
      ['binder', 2],
      ['bulk', 2],
      ['unhoused', 1],
    ]);
  });

  it('takes a deck’s copies from the binder, and from the box when the deck got them there', () => {
    const [r] = buildAllRows(
      [row('039', 'normal', 3, { bulk: 1 })],
      library(deck({ normal: 2 }, { normal: 1 })),
      sets,
      order,
    );
    // 3 owned, 1 of them in the box: the deck took one from each home, leaving one binder copy.
    expect(r!.places).toEqual([
      { kind: 'binder', page: 4, row: 1, column: 3, count: 1 },
      { kind: 'deck', deckId: 'd1', name: 'Sith', count: 2 },
    ]);
  });

  it('shows the copy left in the binder beside the deck’s', () => {
    const [r] = buildAllRows([row('039', 'normal', 3)], library(deck({ normal: 1 })), sets, order);
    expect(r!.places.map((p) => [p.kind, p.count])).toEqual([
      ['binder', 2],
      ['deck', 1],
    ]);
  });

  it('keeps two promos of one card apart, deck copies off the one that may go in a deck', () => {
    const [kept, allowed] = buildAllRows(
      [row('P25-95', 'promo', 1, { keepOut: true }), row('G25-2', 'promo', 1)],
      library(deck({ promo: 1 })),
      sets,
      order,
    ) as [ReturnType<typeof buildAllRows>[number], ReturnType<typeof buildAllRows>[number]];
    // Sorted allowed first, so the deck copy sits on the allowed G25-2.
    expect(kept.num).toBe('G25-2');
    expect(kept.places.map((p) => p.kind)).toEqual(['deck']);
    expect(allowed.num).toBe('P25-95');
    expect(allowed.keepOut).toBe(true);
    expect(allowed.places.map((p) => p.kind)).toEqual(['binder']);
    expect(allowed.printing).toBe('Promo P25-95');
  });

  it('never invents copies: a deck holding more than is owned leaves nothing negative', () => {
    const [r] = buildAllRows([row('039', 'normal', 1)], library(deck({ normal: 3 })), sets, order);
    expect(r!.places.map((p) => [p.kind, p.count])).toEqual([['deck', 1]]);
  });

  it('skips empty rows', () => {
    expect(buildAllRows([row('039', 'normal', 0)], library(), sets, order)).toEqual([]);
  });
});

describe('filterAllRows', () => {
  const rows = buildAllRows(
    [
      row('039', 'normal', 2, { bulk: 1 }),
      row('P25-95', 'promo', 1, { unhoused: 1 }),
      { ...row('005', 'normal', 1), base: 5 },
    ],
    library(),
    sets,
    order,
  );
  const base = { query: '', hiddenSets: [], places: [] };

  it('searches name, subtitle, number and printing', () => {
    expect(filterAllRows(rows, { ...base, query: 'phantom' })).toHaveLength(2);
    expect(filterAllRows(rows, { ...base, query: 'p25-95' }).map((r) => r.num)).toEqual(['P25-95']);
    expect(filterAllRows(rows, { ...base, query: 'early' }).map((r) => r.base)).toEqual([5]);
  });

  it('shows only printings with copies in a chosen place', () => {
    expect(filterAllRows(rows, { ...base, places: ['bulk'] }).map((r) => r.num)).toEqual(['039']);
    expect(filterAllRows(rows, { ...base, places: ['unhoused'] }).map((r) => r.num)).toEqual([
      'P25-95',
    ]);
  });

  it('leaves out hidden sets', () => {
    expect(filterAllRows(rows, { ...base, hiddenSets: ['LOF'] })).toEqual([]);
  });
});

describe('sortAllRows', () => {
  const rows = buildAllRows(
    [
      { setKey: 'LOF', base: 39, num: '039', variant: 'normal', count: 1 },
      { setKey: 'LOF', base: 5, num: '005', variant: 'normal', count: 3, bulk: 3 },
    ],
    { customDecks: [] } as unknown as DeckLibrary,
    sets,
    order,
  );
  const names = (sort: Parameters<typeof sortAllRows>[1]) =>
    sortAllRows(rows, sort, order).map((r) => r.name);

  it('keeps catalog order with no sort', () => {
    expect(names(null)).toEqual(['Early Card', 'Darth Sidious']);
  });

  it('sorts either way, by text, number and rank', () => {
    expect(names({ key: 'card', dir: 'asc' })).toEqual(['Darth Sidious', 'Early Card']);
    expect(names({ key: 'copies', dir: 'desc' })).toEqual(['Early Card', 'Darth Sidious']);
    expect(names({ key: 'cost', dir: 'asc' })).toEqual(['Darth Sidious', 'Early Card']);
    expect(names({ key: 'rarity', dir: 'desc' })).toEqual(['Darth Sidious', 'Early Card']);
    expect(names({ key: 'where', dir: 'asc' })).toEqual(['Darth Sidious', 'Early Card']);
  });

  it('puts a missing value last whichever way it runs', () => {
    // Early Card has no cost.
    expect(names({ key: 'cost', dir: 'desc' })).toEqual(['Darth Sidious', 'Early Card']);
  });
});

describe('filterAllRows, card and printing filters', () => {
  const rows = buildAllRows(
    [
      { setKey: 'LOF', base: 39, num: '039', variant: 'normal', count: 4 },
      { setKey: 'LOF', base: 39, num: 'P25-95', variant: 'promo', count: 1 },
      { setKey: 'LOF', base: 39, num: 'P25-96', variant: 'promo', count: 1, checked: true },
      { setKey: 'LOF', base: 5, num: '005', variant: 'normal', count: 2, keepOut: true },
    ],
    { customDecks: [] } as unknown as DeckLibrary,
    sets,
    order,
  );
  const base = { query: '', hiddenSets: [], places: [] } as const;
  const nums = (filter: Partial<Parameters<typeof filterAllRows>[1]>) =>
    filterAllRows(rows, { ...base, ...filter }).map((r) => r.num);

  it('filters by the aspect, rarity and type chips', () => {
    expect(nums({ chips: { ...EMPTY_FILTERS, type: ['Event'] } })).toEqual(['005']);
    expect(nums({ chips: { ...EMPTY_FILTERS, aspect: ['Villainy'] } })).toEqual([
      '039',
      'P25-95',
      'P25-96',
    ]);
    expect(nums({ chips: { ...EMPTY_FILTERS, rarity: ['Common'] } })).toEqual(['005']);
  });

  it('filters by printing and by how many copies', () => {
    expect(nums({ variants: ['promo'] })).toEqual(['P25-95', 'P25-96']);
    expect(nums({ copies: ['more'] })).toEqual(['039']);
    expect(nums({ copies: ['1', '2'] })).toEqual(['005', 'P25-95', 'P25-96']);
    expect(copyBand(7)).toBe('more');
  });

  it('filters by flag: kept out of decks, and promos still to confirm', () => {
    expect(nums({ flags: ['noDecks'] })).toEqual(['005']);
    // Only the promo whose version was never confirmed; the confirmed one and plain cards are left out.
    expect(nums({ flags: ['toConfirm'] })).toEqual(['P25-95']);
  });
});
