import { describe, expect, it } from 'vitest';

import type { SavedDeck } from '~/domain/decks';

import type { Card } from '~/domain/types';

import {
  cardKind,
  cardsNeeded,
  availableCounts,
  contentsToRows,
  deckAspects,
  deckLegalityErrors,
  deckRotationNotice,
  formatLabel,
  rotationNoticeText,
  hasNonLegalCards,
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

describe('hasNonLegalCards', () => {
  const card = (Name: string) => ({ Name }) as Card;
  const lookup = new Map([
    ['SOR', { byNumber: new Map([[1, card('Old Card')]]), baseCards: [card('Old Card')] }],
    ['LAW', { byNumber: new Map([[2, card('New Card')]]), baseCards: [card('New Card')] }],
  ]);
  const before = new Date(2026, 1, 1);
  const after = new Date(2026, 5, 1);
  const old = { setKey: 'SOR', baseNumber: 1, count: 1 };
  const fresh = { setKey: 'LAW', baseNumber: 2, count: 1 };

  it('flags a Premier deck with rotated cards, only once rotation is in force', () => {
    const d = deck({ mainDeck: [old] });
    expect(hasNonLegalCards(d, lookup, before)).toBe(false);
    expect(hasNonLegalCards(d, lookup, after)).toBe(true);
  });

  it('leaves the saved format alone and does not flag legal or Eternal decks', () => {
    const legal = deck({ leader: fresh, base: fresh, mainDeck: [fresh] });
    expect(hasNonLegalCards(legal, lookup, after)).toBe(false);
    const eternal = { ...deck({ mainDeck: [old] }), format: 'eternal' as const };
    expect(hasNonLegalCards(eternal, lookup, after)).toBe(false);
  });
});

describe('deckLegalityErrors', () => {
  const after = new Date(2026, 5, 1);
  const cards = new Map<number, Card>();
  for (let n = 1; n <= 60; n++) cards.set(n, { Name: `Card ${n}`, Set: 'LAW' } as Card);
  const lookup = new Map([['LAW', { byNumber: cards, baseCards: [...cards.values()] }]]);
  const at = (n: number, count = 1) => ({ setKey: 'LAW', baseNumber: n, count });
  /** A legal Premier deck: a leader, a base and 50 distinct main-deck cards. */
  const legal = (): SavedDeck =>
    deck({
      leader: at(1),
      base: at(2),
      mainDeck: Array.from({ length: 50 }, (_, i) => at(10 + i)),
      sideboard: [],
    });

  it('is empty for a legal deck', () => {
    expect(deckLegalityErrors(legal(), lookup, after)).toEqual([]);
  });

  it('reports too few cards', () => {
    const short = { ...legal(), mainDeck: legal().mainDeck.slice(0, 40) };
    expect(deckLegalityErrors(short, lookup, after)).toEqual([
      'Premier needs at least 50 cards in the main deck — this deck has 40.',
    ]);
  });

  it('reports a copy limit across the main deck and sideboard', () => {
    const over = {
      ...legal(),
      mainDeck: [at(10, 3), ...legal().mainDeck.slice(1)],
      sideboard: [at(10)],
    };
    expect(deckLegalityErrors(over, lookup, after)).toEqual([
      'Card 10 appears 4× — the limit is 3.',
    ]);
  });

  it('judges the deck by its own saved format, and leaves out warnings', () => {
    const big = { ...legal(), sideboard: Array.from({ length: 12 }, (_, i) => at(3 + i)) };
    expect(deckLegalityErrors(big, lookup, after)).toEqual([]);
    const twoLeaders = { ...legal(), format: 'twinSuns' as const };
    expect(deckLegalityErrors(twoLeaders, lookup, after).join(' ')).toContain('exactly 2 leaders');
  });
});

describe('deckRotationNotice', () => {
  const card = (Name: string, Subtitle?: string) => ({ Name, Subtitle }) as Card;
  const lookup = new Map([
    [
      'JTL',
      {
        byNumber: new Map([
          [1, card('Leader One')],
          [2, card('Base One')],
          [3, card('Gone Soon', 'Sub')],
        ]),
        baseCards: [card('Leader One'), card('Base One'), card('Gone Soon', 'Sub')],
      },
    ],
    ['LAW', { byNumber: new Map([[4, card('Stays')]]), baseCards: [card('Stays')] }],
  ]);
  const schedule = [{ sets: ['JTL'], effective: '2027-02-12' }];
  const today = new Date(2026, 11, 20);
  const jtl = (baseNumber: number) => ({ setKey: 'JTL', baseNumber, count: 1 });

  it('lists the distinct cards that rotate out, with the date and days away', () => {
    const d = deck({ leader: jtl(1), base: jtl(2), mainDeck: [jtl(3), jtl(3)], sideboard: [] });
    const notice = deckRotationNotice(d, lookup, today, schedule);
    expect(notice).toMatchObject({ effective: '2027-02-12', daysAway: 54 });
    expect(notice?.cards).toEqual(['Leader One', 'Base One', 'Gone Soon - Sub']);
    expect(rotationNoticeText(notice!, 'Premier')).toBe(
      '3 cards rotate out of Premier on Feb 12, 2027 (in 54 days): Leader One, Base One, Gone Soon - Sub',
    );
  });

  it('is null for a deck with nothing rotating, for Eternal, and outside the window', () => {
    const safe = deck({
      leader: { setKey: 'LAW', baseNumber: 4, count: 1 },
      base: { setKey: 'LAW', baseNumber: 4, count: 1 },
      mainDeck: [],
      sideboard: [],
    });
    expect(deckRotationNotice(safe, lookup, today, schedule)).toBeNull();
    const old = deck({ leader: jtl(1), base: jtl(2), mainDeck: [], sideboard: [] });
    expect(deckRotationNotice({ ...old, format: 'eternal' }, lookup, today, schedule)).toBeNull();
    expect(deckRotationNotice(old, lookup, new Date(2026, 9, 1), schedule)).toBeNull();
  });

  it('says tomorrow on the last day', () => {
    const d = deck({ leader: jtl(1), base: jtl(2), mainDeck: [], sideboard: [] });
    const notice = deckRotationNotice(d, lookup, new Date(2027, 1, 11), schedule);
    expect(rotationNoticeText(notice!, 'Premier')).toContain('(tomorrow)');
  });
});

describe('availableCounts', () => {
  const row = (baseNumber: number, count: number) => ({
    setKey: 'SOR' as const,
    baseNumber,
    count,
  });

  it("counts free copies plus those already in this deck's box", () => {
    const free = (_s: string, b: number) => (b === 1 ? 1 : 0);
    expect(availableCounts([row(1, 3), row(2, 2)], free, new Map([['SOR:2', 2]]))).toEqual([1, 2]);
  });

  it('shares copies between rows of the same card, in order', () => {
    expect(availableCounts([row(1, 2), row(1, 1)], () => 3, new Map())).toEqual([3, 1]);
  });
});
