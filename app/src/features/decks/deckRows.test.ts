import { describe, expect, it } from 'vitest';

import type { SavedDeck } from '~/domain/decks';

import type { Card } from '~/domain/types';

import {
  cardKind,
  cardsNeeded,
  contentsToRows,
  deckAspects,
  effectiveFormat,
  formatLabel,
  rotatedOutOfPremier,
  orderDeckRows,
  sideboardNeeded,
} from './deckRows';

const ref = (baseNumber: number, count: number) => ({ setKey: 'SOR', baseNumber, count });

function deck(over: Partial<SavedDeck>): SavedDeck {
  return {
    id: 'd',
    name: 'Deck',
    createdAt: '',
    updatedAt: '',
    physical: false,
    copies: 1,
    sourceText: '',
    constructed: false,
    pulledCards: [],
    leader: ref(1, 1),
    base: ref(19, 1),
    mainDeck: [ref(33, 3)],
    sideboard: [ref(40, 1)],
    ...over,
  };
}

describe('cardsNeeded', () => {
  it('counts copies to buy, leaving the sideboard out', () => {
    const owned = (_set: string, base: number) => (base === 33 ? 1 : 0);
    // Leader 1 + base 1 + 2 Death Troopers; the sideboard card does not count.
    expect(cardsNeeded(deck({}), owned)).toBe(4);
  });
});

describe('sideboardNeeded', () => {
  it('counts only sideboard copies to buy', () => {
    const owned = (_set: string, base: number) => (base === 40 ? 0 : 5);
    const d = deck({});
    expect(cardsNeeded(d, owned)).toBe(0);
    expect(sideboardNeeded(d, owned)).toBe(1);
  });
});

describe('formatLabel', () => {
  it('reads two leaders as Twin Suns', () => {
    expect(formatLabel(deck({}))).toBe('Premier');
    expect(formatLabel(deck({ secondLeader: ref(2, 1) }))).toBe('Twin Suns');
  });
});

describe('deckAspects', () => {
  const card = (Aspects: string[]) => ({ Aspects }) as Card;
  const lookup = new Map([
    [
      'SOR',
      {
        byNumber: new Map([
          [1, card(['Vigilance', 'Villainy'])],
          [2, card(['Aggression', 'Villainy'])],
          [19, card(['Vigilance'])],
        ]),
        baseCards: [],
      },
    ],
  ]);

  it('lists leader then base aspects, with the affiliation last', () => {
    expect(deckAspects(deck({}), lookup)).toEqual(['Vigilance', 'Vigilance', 'Villainy']);
  });

  it('shows a shared Twin Suns affiliation once', () => {
    expect(deckAspects(deck({ secondLeader: ref(2, 1) }), lookup)).toEqual([
      'Vigilance',
      'Aggression',
      'Vigilance',
      'Villainy',
    ]);
  });

  it('skips cards missing from the catalog', () => {
    expect(deckAspects(deck({ base: ref(99, 1) }), lookup)).toEqual(['Vigilance', 'Villainy']);
  });
});

describe('cardKind', () => {
  it('names a unit by its arena', () => {
    expect(cardKind('Unit', ['Ground'])).toBe('Ground unit');
    expect(cardKind('Unit', ['Space'])).toBe('Space unit');
  });

  it('gives upgrades and events their type', () => {
    expect(cardKind('Upgrade', undefined)).toBe('Upgrade');
    expect(cardKind('Event', undefined)).toBe('Event');
  });

  it('leaves leaders and bases to their role', () => {
    expect(cardKind('Leader', ['Ground'])).toBeUndefined();
    expect(cardKind('Base', undefined)).toBeUndefined();
  });
});

describe('orderDeckRows', () => {
  type Row = Parameters<typeof orderDeckRows>[0][number];
  const row = (name: string, over: Partial<Row>): Row => ({ role: 'deck', name, ...over });

  it('lists leader and base, then each zone by ground, space, events, upgrades, then cost', () => {
    const rows = [
      row('Upgrade', { type: 'Upgrade', cost: 1 }),
      row('Side event', { role: 'sideboard', type: 'Event', cost: 1 }),
      row('Big ground', { type: 'Unit', arenas: ['Ground'], cost: 5 }),
      row('Event', { type: 'Event', cost: 2 }),
      row('Fighter', { type: 'Unit', arenas: ['Space'], cost: 2 }),
      row('Base', { role: 'base', type: 'Base' }),
      row('Small ground', { type: 'Unit', arenas: ['Ground'], cost: 2 }),
      row('Leader', { role: 'leader', type: 'Leader', cost: 6 }),
    ];
    const ordered = orderDeckRows(rows);
    expect(ordered.map((e) => e.row.name)).toEqual([
      'Leader',
      'Base',
      'Small ground',
      'Big ground',
      'Fighter',
      'Event',
      'Upgrade',
      'Side event',
    ]);
    // Each still knows where it was, for columns aligned with the input.
    expect(ordered.map((e) => e.index)).toEqual([7, 5, 6, 2, 4, 3, 0, 1]);
  });
});

describe('cards borrowed from a precon', () => {
  const loan = { preconKey: 'p', setKey: 'SOR', baseNumber: 33, count: 1 };
  const lookup = new Map([
    [
      'SOR',
      {
        byNumber: new Map([
          [1, { Name: 'L' } as Card],
          [19, { Name: 'B' } as Card],
          [33, { Name: 'M' } as Card],
          [40, { Name: 'S' } as Card],
        ]),
        baseCards: [],
      },
    ],
  ]);
  // Own everything but the borrowed #33 (and the sideboard card).
  const owned = (_set: string, base: number) => (base === 33 || base === 40 ? 2 : 1);

  it('counts them as had, and not to buy', () => {
    const d = deck({ borrowed: [loan] });
    expect(cardsNeeded(d, owned)).toBe(0);
    const row = contentsToRows(d, lookup, (_s, b) => (b === 33 ? 0 : 1)).find(
      (r) => r.baseNumber === 33,
    )!;
    expect(row).toMatchObject({ have: 1, needed: 2, borrowed: 1 });
  });

  it('leaves the total alone when there is no loan', () => {
    const none = (_s: string, b: number) => (b === 33 ? 0 : 1);
    expect(cardsNeeded(deck({}), none)).toBe(3);
    expect(cardsNeeded(deck({ borrowed: [loan] }), none)).toBe(2);
  });
});

describe('cards sitting in an owned precon', () => {
  const lookup = new Map([
    [
      'SOR',
      {
        byNumber: new Map([
          [1, { Name: 'L' } as Card],
          [19, { Name: 'B' } as Card],
          [33, { Name: 'M' } as Card],
          [40, { Name: 'S' } as Card],
        ]),
        baseCards: [],
      },
    ],
  ]);
  const none = () => 0;

  it('flags only as many missing copies as the precons hold', () => {
    const rows = contentsToRows(deck({}), lookup, none, new Map([['SOR:33', 2]]));
    expect(rows.find((r) => r.baseNumber === 33)).toMatchObject({ needed: 3, inPrecon: 2 });
  });

  it('never flags more than is needed, and leaves still-owned cards alone', () => {
    const owned = (_s: string, b: number) => (b === 33 ? 3 : 0);
    const rows = contentsToRows(deck({}), lookup, owned, new Map([['SOR:33', 2]]));
    expect(rows.find((r) => r.baseNumber === 33)?.inPrecon).toBeUndefined();
  });

  it('flags nothing without precons', () => {
    expect(contentsToRows(deck({}), lookup, none).some((r) => r.inPrecon)).toBe(false);
  });
});

describe('a card listed in both main deck and sideboard', () => {
  const lookup = new Map([
    [
      'SOR',
      {
        byNumber: new Map([
          [1, { Name: 'L' } as Card],
          [19, { Name: 'B' } as Card],
          [33, { Name: 'M' } as Card],
        ]),
        baseCards: [],
      },
    ],
  ]);

  it('shares the owned copies, main deck first, so the rows agree with the header', () => {
    // Own two copies of #33, but the main deck uses 2 and the sideboard wants a third.
    const d = deck({ mainDeck: [ref(33, 2)], sideboard: [ref(33, 1)] });
    const owned = (_s: string, b: number) => (b === 33 ? 2 : 1);
    const rows = contentsToRows(d, lookup, owned).filter((r) => r.baseNumber === 33);
    expect(rows.map((r) => [r.role, r.have, r.needed])).toEqual([
      ['deck', 2, 0],
      ['sideboard', 0, 1],
    ]);
    expect(sideboardNeeded(d, owned)).toBe(1);
  });
});

describe('effectiveFormat', () => {
  const card = (Name: string) => ({ Name }) as Card;
  const lookup = new Map([
    ['SOR', { byNumber: new Map([[1, card('Old Card')]]), baseCards: [card('Old Card')] }],
    ['LAW', { byNumber: new Map([[2, card('New Card')]]), baseCards: [card('New Card')] }],
  ]);
  const before = new Date(2026, 1, 1);
  const after = new Date(2026, 5, 1);

  it('reads a Premier deck with rotated cards as Eternal, only once rotation is in force', () => {
    const d = deck({ mainDeck: [{ setKey: 'SOR', baseNumber: 1, count: 1 }] });
    expect(effectiveFormat(d, lookup, before)).toBe('premier');
    expect(effectiveFormat(d, lookup, after)).toBe('eternal');
    expect(rotatedOutOfPremier(d, lookup, after)).toBe(true);
  });

  it('leaves legal and non-Premier decks alone', () => {
    const legal = deck({
      leader: { setKey: 'LAW', baseNumber: 2, count: 1 },
      base: { setKey: 'LAW', baseNumber: 2, count: 1 },
      mainDeck: [{ setKey: 'LAW', baseNumber: 2, count: 1 }],
    });
    expect(effectiveFormat(legal, lookup, after)).toBe('premier');
    const eternal = {
      ...deck({ mainDeck: [{ setKey: 'SOR', baseNumber: 1, count: 1 }] }),
      format: 'eternal' as const,
    };
    expect(effectiveFormat(eternal, lookup, after)).toBe('eternal');
    expect(rotatedOutOfPremier(eternal, lookup, after)).toBe(false);
  });
});
