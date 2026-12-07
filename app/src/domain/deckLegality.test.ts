import { describe, expect, it } from 'vitest';
import {
  buildCardPool,
  checkDeckLegality,
  deckStats,
  detectPlayFormat,
  isLegalIn,
  isSuspendedIn,
  rotatesOutSoon,
  upcomingRotation,
  PREMIER_ROTATIONS,
  rotatedFromPremier,
} from './deckLegality';
import type { ResolvedDeckRow } from './decklist';

function row(
  partial: Partial<ResolvedDeckRow> &
    Pick<ResolvedDeckRow, 'role' | 'setKey' | 'baseNumber' | 'count'>,
): ResolvedDeckRow {
  return { name: `Card ${partial.baseNumber}`, price: 0, ambiguous: false, ...partial };
}

/** A main deck of `size` cards spread over distinct singleton titles, starting at card #100. */
function singletonDeck(size: number, setKey = 'TS26'): ResolvedDeckRow[] {
  return Array.from({ length: size }, (_, i) =>
    row({ role: 'deck', setKey, baseNumber: 100 + i, count: 1 }),
  );
}

/** A main deck of `size` cards using 3-ofs, the Premier default. */
function playsetDeck(size: number, setKey = 'SOR'): ResolvedDeckRow[] {
  return Array.from({ length: size / 3 }, (_, i) =>
    row({ role: 'deck', setKey, baseNumber: 100 + i, count: 3 }),
  );
}

const premierDeck: ResolvedDeckRow[] = [
  row({ role: 'leader', setKey: 'SOR', baseNumber: 1, count: 1 }),
  row({ role: 'base', setKey: 'SOR', baseNumber: 2, count: 1 }),
  ...playsetDeck(51),
];

const twinSunsDeck: ResolvedDeckRow[] = [
  row({ role: 'leader', setKey: 'TS26', baseNumber: 1, count: 1 }),
  row({ role: 'leader', setKey: 'TS26', baseNumber: 2, count: 1 }),
  row({ role: 'base', setKey: 'TS26', baseNumber: 3, count: 1 }),
  ...singletonDeck(80),
];

function codes(rows: ResolvedDeckRow[], choice?: 'auto' | 'premier' | 'twinSuns') {
  return checkDeckLegality(rows, choice).issues.map((i) => i.code);
}

describe('detectPlayFormat', () => {
  it('reads a single leader as Premier', () => {
    expect(detectPlayFormat(premierDeck)).toBe('premier');
  });

  it('reads two leaders as Twin Suns', () => {
    expect(detectPlayFormat(twinSunsDeck)).toBe('twinSuns');
  });

  it('reads a leaderless list as Premier rather than guessing from deck size', () => {
    expect(detectPlayFormat(singletonDeck(80))).toBe('premier');
  });

  describe('Eternal', () => {
    const after = new Date(2026, 11, 6);
    const oldCard = (setKey: string) =>
      row({ role: 'deck', setKey, baseNumber: 500, count: 1, name: 'Old Card' });
    const pool = (...sets: Array<[string, string]>) =>
      buildCardPool(sets.map(([setKey, Name]) => ({ setKey, baseCards: [{ Name } as never] })));

    it('reads a list with a rotated card as Eternal', () => {
      const rows = [...premierDeck, oldCard('SOR')];
      expect(detectPlayFormat(rows, pool(['SOR', 'Old Card']), after)).toBe('eternal');
    });

    it('keeps it Premier when a legal reprint exists, or the card has not rotated', () => {
      const reprinted = pool(['SOR', 'Old Card'], ['IC27', 'Old Card']);
      expect(detectPlayFormat([oldCard('SOR')], reprinted, after)).toBe('premier');
      expect(detectPlayFormat([oldCard('ASH')], pool(['ASH', 'Old Card']), after)).toBe('premier');
    });

    it('reads a list with a card suspended in Premier as Eternal, with or without a pool', () => {
      const neel = row({
        role: 'deck',
        setKey: 'ASH',
        baseNumber: 248,
        count: 1,
        name: 'Neel',
        subtitle: 'The Cutest Boy',
      });
      expect(detectPlayFormat([neel], undefined, after)).toBe('eternal');
      expect(detectPlayFormat([neel], pool(['ASH', 'Neel']), after)).toBe('eternal');
    });

    it('cannot judge rotation without a pool, and Twin Suns stays Twin Suns', () => {
      expect(detectPlayFormat([...premierDeck, oldCard('SOR')], undefined, after)).toBe('premier');
      const rows = [...twinSunsDeck, oldCard('SOR')];
      expect(detectPlayFormat(rows, pool(['SOR', 'Old Card']), after)).toBe('twinSuns');
    });

    it('auto-detected Eternal gets no rotation error for the cards that made it Eternal', () => {
      const rows = [...premierDeck, oldCard('SOR')];
      const result = checkDeckLegality(rows, 'auto', pool(['SOR', 'Old Card']), after);
      expect(result.format).toBe('eternal');
      expect(result.autoDetected).toBe(true);
      expect(result.issues.some((i) => i.code === 'rotated')).toBe(false);
    });
  });
});

describe('deckStats', () => {
  it('counts copies for deck size but distinct rows for title count', () => {
    expect(deckStats(premierDeck)).toEqual({
      leaderCount: 1,
      baseCount: 1,
      mainDeckSize: 51,
      sideboardSize: 0,
      distinctMainDeckCards: 17,
    });
  });

  it('counts sideboard cards separately from the main deck', () => {
    const rows = [
      ...premierDeck,
      row({ role: 'sideboard', setKey: 'SOR', baseNumber: 900, count: 2 }),
    ];
    expect(deckStats(rows).sideboardSize).toBe(2);
    expect(deckStats(rows).mainDeckSize).toBe(51);
  });
});

describe('checkDeckLegality — Premier', () => {
  it('passes a 1-leader, 1-base, 51-card deck', () => {
    const result = checkDeckLegality(premierDeck);
    expect(result.format).toBe('premier');
    expect(result.autoDetected).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.legal).toBe(true);
  });

  it('flags a deck under 50 cards', () => {
    const rows = [premierDeck[0], premierDeck[1], ...playsetDeck(48)];
    expect(codes(rows)).toEqual(['deck-size']);
  });

  it('lowers the minimum when the base says so (Thermal Oscillator)', () => {
    const oscillator = row({
      role: 'base',
      setKey: 'JTL',
      baseNumber: 25,
      count: 1,
      text: 'Your minimum deck size is decreased by 5 cards.',
    });
    const ok = checkDeckLegality([premierDeck[0], oscillator, ...playsetDeck(45)]);
    expect(ok.minDeck).toBe(45);
    expect(ok.issues).toEqual([]);
    expect(codes([premierDeck[0], oscillator, ...playsetDeck(42)])).toEqual(['deck-size']);
  });

  it('raises the minimum when the base says so', () => {
    const big = row({
      role: 'base',
      setKey: 'JTL',
      baseNumber: 26,
      count: 1,
      text: 'Your minimum deck size is increased by 10 cards.',
    });
    const result = checkDeckLegality([premierDeck[0], big, ...playsetDeck(51)]);
    expect(result.minDeck).toBe(60);
    expect(result.issues.map((i) => i.code)).toEqual(['deck-size']);
    expect(codes([premierDeck[0], big, ...playsetDeck(60)])).toEqual([]);
  });

  it('flags a 4th copy of a card', () => {
    const rows = [...premierDeck, row({ role: 'deck', setKey: 'SOR', baseNumber: 100, count: 1 })];
    expect(codes(rows)).toContain('copy-limit');
  });

  it('allows a card whose own text raises its limit', () => {
    const rows = [
      premierDeck[0],
      premierDeck[1],
      ...playsetDeck(36),
      row({ role: 'deck', setKey: 'SOR', baseNumber: 500, count: 15, maxCopies: 15 }),
    ];
    expect(codes(rows)).toEqual([]);
  });

  it('warns, but stays legal, when the sideboard is over 10 cards', () => {
    const sideboard = Array.from({ length: 11 }, (_, i) =>
      row({ role: 'sideboard', setKey: 'SOR', baseNumber: 900 + i, count: 1 }),
    );
    const result = checkDeckLegality([...premierDeck, ...sideboard]);
    expect(result.issues.map((i) => i.severity)).toEqual(['warning']);
    expect(result.legal).toBe(true);
  });
});

describe('checkDeckLegality — Twin Suns', () => {
  it('passes a 2-leader, 1-base, 80-card singleton deck', () => {
    const result = checkDeckLegality(twinSunsDeck);
    expect(result.format).toBe('twinSuns');
    expect(result.issues).toEqual([]);
    expect(result.legal).toBe(true);
  });

  it('flags a deck under 80 cards', () => {
    const rows = [twinSunsDeck[0], twinSunsDeck[1], twinSunsDeck[2], ...singletonDeck(60)];
    expect(codes(rows)).toEqual(['deck-size']);
  });

  it('flags a repeated card, since Twin Suns is singleton', () => {
    const rows = [
      twinSunsDeck[0],
      twinSunsDeck[1],
      twinSunsDeck[2],
      ...singletonDeck(78),
      row({ role: 'deck', setKey: 'TS26', baseNumber: 500, count: 2 }),
    ];
    const result = checkDeckLegality(rows);
    expect(result.issues.map((i) => i.code)).toEqual(['copy-limit']);
    expect(result.issues[0].message).toContain('only 1 copy');
  });

  it('counts main deck and sideboard together against the copy limit', () => {
    const rows = [
      twinSunsDeck[0],
      twinSunsDeck[1],
      twinSunsDeck[2],
      ...singletonDeck(80),
      row({ role: 'sideboard', setKey: 'TS26', baseNumber: 100, count: 1 }),
    ];
    expect(codes(rows)).toEqual(['copy-limit']);
  });

  it('treats the same card from two sets as one card', () => {
    const rows = [
      twinSunsDeck[0],
      twinSunsDeck[1],
      twinSunsDeck[2],
      ...singletonDeck(79),
      row({ role: 'deck', setKey: 'SOR', baseNumber: 700, name: 'Vanquish', count: 1 }),
      row({ role: 'deck', setKey: 'TS26', baseNumber: 701, name: 'Vanquish', count: 1 }),
    ];
    expect(codes(rows)).toEqual(['copy-limit']);
  });

  it('keeps a subtitle-distinguished card separate from its namesake', () => {
    const rows = [
      twinSunsDeck[0],
      twinSunsDeck[1],
      twinSunsDeck[2],
      ...singletonDeck(78),
      row({
        role: 'deck',
        setKey: 'TS26',
        baseNumber: 700,
        name: 'Luke Skywalker',
        subtitle: 'Faithful Friend',
        count: 1,
      }),
      row({
        role: 'deck',
        setKey: 'TS26',
        baseNumber: 701,
        name: 'Luke Skywalker',
        subtitle: 'Jedi Knight',
        count: 1,
      }),
    ];
    expect(codes(rows)).toEqual([]);
  });

  it('flags a third leader', () => {
    const rows = [
      ...twinSunsDeck,
      row({ role: 'leader', setKey: 'TS26', baseNumber: 4, count: 1 }),
    ];
    expect(codes(rows)).toContain('leader-count');
  });

  it('flags the same leader listed twice rather than two different ones', () => {
    const rows = [
      row({ role: 'leader', setKey: 'TS26', baseNumber: 1, count: 2 }),
      twinSunsDeck[2],
      ...singletonDeck(80),
    ];
    expect(codes(rows)).toEqual(['leader-copies']);
  });

  it('flags a second base', () => {
    const rows = [...twinSunsDeck, row({ role: 'base', setKey: 'TS26', baseNumber: 4, count: 1 })];
    expect(codes(rows)).toContain('base-count');
  });
});

describe('checkDeckLegality — explicit format choice', () => {
  it('judges a Premier-shaped deck against Twin Suns rules when asked', () => {
    const result = checkDeckLegality(premierDeck, 'twinSuns');
    expect(result.autoDetected).toBe(false);
    expect(result.issues.map((i) => i.code)).toContain('leader-count');
    expect(result.issues.map((i) => i.code)).toContain('deck-size');
    expect(result.issues.map((i) => i.code)).toContain('copy-limit');
  });

  it('judges a Twin Suns deck against Premier rules when asked', () => {
    const result = checkDeckLegality(twinSunsDeck, 'premier');
    expect(result.issues.map((i) => i.code)).toEqual(['leader-count']);
  });
});

describe('Premier rotation', () => {
  const card = (Name: string, Number: number) => ({ Name, Number, Set: '' });
  const pool = buildCardPool([
    { setKey: 'SOR', baseCards: [card('Card 1', 1), card('Card 2', 2), card('Vanquish', 3)] },
    { setKey: 'LAW', baseCards: [card('Vanquish', 90)] },
  ]);

  it('a card printed only in a rotated set is not Premier-legal; a reprint keeps it legal', () => {
    expect(isLegalIn('premier', { name: 'Card 1', setKey: 'SOR' }, pool)).toBe(false);
    expect(isLegalIn('premier', { name: 'Vanquish', setKey: 'SOR' }, pool)).toBe(true);
    expect(isLegalIn('eternal', { name: 'Card 1', setKey: 'SOR' }, pool)).toBe(true);
    expect(isLegalIn('twinSuns', { name: 'Card 1', setKey: 'SOR' }, pool)).toBe(true);
  });

  it('flags rotated cards in Premier only, once per title', () => {
    const rows = [
      row({ role: 'leader', setKey: 'SOR', baseNumber: 1, count: 1, name: 'Card 1' }),
      row({ role: 'base', setKey: 'LAW', baseNumber: 2, count: 1, name: 'Card 2' }),
      ...Array.from({ length: 17 }, () =>
        row({ role: 'deck', setKey: 'SOR', baseNumber: 3, count: 3, name: 'Vanquish' }),
      ),
    ];
    const premier = checkDeckLegality(rows, 'premier', pool).issues.filter(
      (i) => i.code === 'rotated',
    );
    expect(premier.map((i) => i.message)).toEqual([
      'Card 1 has rotated out of Premier — none of its sets are legal.',
      'Card 2 has rotated out of Premier — none of its sets are legal.',
    ]);
    expect(checkDeckLegality(rows, 'eternal', pool).issues.some((i) => i.code === 'rotated')).toBe(
      false,
    );
  });

  describe('Icons 2027 reprints of rotated cards', () => {
    const iconCard = (Name: string, Number: number, Subtitle?: string) => ({
      Name,
      Subtitle,
      Number,
      Set: '',
    });
    const iconsPool = buildCardPool([
      {
        setKey: 'SOR',
        baseCards: [iconCard('Echo Base', 1, 'Hoth'), iconCard('Death Trooper', 2)],
      },
      {
        setKey: 'SHD',
        baseCards: [iconCard('Rune Haako', 3, 'Scheming Second'), iconCard('Only Old', 4)],
      },
      {
        setKey: 'IC27',
        baseCards: [iconCard('Echo Base', 10, 'Hoth'), iconCard('Death Trooper', 11)],
      },
    ]);

    it('a rotated card reprinted in IC27 is Premier-legal again, whichever print is used', () => {
      expect(
        isLegalIn('premier', { name: 'Echo Base', subtitle: 'Hoth', setKey: 'SOR' }, iconsPool),
      ).toBe(true);
      expect(isLegalIn('premier', { name: 'Death Trooper', setKey: 'SOR' }, iconsPool)).toBe(true);
      expect(isLegalIn('premier', { name: 'Death Trooper', setKey: 'IC27' }, iconsPool)).toBe(true);
    });

    it('matches on name and subtitle, so a rotated card sharing only a name stays illegal', () => {
      expect(
        isLegalIn(
          'premier',
          { name: 'Rune Haako', subtitle: 'Scheming Second', setKey: 'SHD' },
          iconsPool,
        ),
      ).toBe(false);
      expect(isLegalIn('premier', { name: 'Only Old', setKey: 'SHD' }, iconsPool)).toBe(false);
      expect(
        isLegalIn('premier', { name: 'Echo Base', subtitle: 'Other', setKey: 'SOR' }, iconsPool),
      ).toBe(false);
    });

    it('the deck check raises no rotation error for old prints of reprinted cards', () => {
      const rows = [
        row({
          role: 'leader',
          setKey: 'SOR',
          baseNumber: 1,
          count: 1,
          name: 'Echo Base',
          subtitle: 'Hoth',
        }),
        row({ role: 'deck', setKey: 'SOR', baseNumber: 2, count: 3, name: 'Death Trooper' }),
        row({ role: 'deck', setKey: 'SHD', baseNumber: 4, count: 1, name: 'Only Old' }),
      ];
      const rotated = checkDeckLegality(rows, 'premier', iconsPool).issues.filter(
        (i) => i.code === 'rotated',
      );
      expect(rotated.map((i) => i.message)).toEqual([
        'Only Old has rotated out of Premier — none of its sets are legal.',
      ]);
    });
  });
});

describe('Premier rotation schedule', () => {
  const day = (iso: string) => new Date(`${iso}T12:00:00`);

  it('the first rotation took SOR, SHD and TWI out, and everything else stays legal', () => {
    expect([...rotatedFromPremier(day('2026-11-28'))].sort()).toEqual(['SHD', 'SOR', 'TWI']);
  });

  it('the second rotation takes JTL, LOF and SEC out on 2027-02-12, the day Legacy of Skywalker is legal', () => {
    expect(PREMIER_ROTATIONS.find((r) => r.sets.includes('SEC'))?.effective).toBe('2027-02-12');
    expect(rotatedFromPremier(day('2027-02-11')).has('SEC')).toBe(false);
    expect([...rotatedFromPremier(day('2027-02-12'))].sort()).toEqual([
      'JTL',
      'LOF',
      'SEC',
      'SHD',
      'SOR',
      'TWI',
    ]);
  });

  it('a rotation with no announced date is not in force', () => {
    const schedule = [{ sets: ['JTL'], effective: null }];
    expect(rotatedFromPremier(day('2099-01-01'), schedule).has('JTL')).toBe(false);
  });

  it('a dated rotation switches on at its day, not before', () => {
    const schedule = [
      { sets: ['SOR'], effective: '2026-03-01' },
      { sets: ['JTL', 'LOF', 'SEC'], effective: '2027-03-12' },
    ];
    expect(rotatedFromPremier(day('2027-03-11'), schedule).has('JTL')).toBe(false);
    expect([...rotatedFromPremier(day('2027-03-12'), schedule)].sort()).toEqual([
      'JTL',
      'LOF',
      'SEC',
      'SOR',
    ]);
  });
});

describe('Suspended cards', () => {
  const before = new Date(2026, 10, 8);
  const after = new Date(2026, 11, 6);
  const neel = { name: 'Neel', subtitle: 'The Cutest Boy' };

  it('suspends a card in the listed format only, from its effective date', () => {
    expect(isSuspendedIn('premier', neel, before)).toBe(false);
    expect(isSuspendedIn('premier', neel, after)).toBe(true);
    expect(isSuspendedIn('eternal', neel, after)).toBe(false);
    expect(isSuspendedIn('twinSuns', neel, after)).toBe(false);
  });

  it('matches name and subtitle, ignoring case, so a namesake stays legal', () => {
    expect(
      isSuspendedIn('premier', { name: 'cad bane', subtitle: 'still faster than you' }, after),
    ).toBe(true);
    expect(isSuspendedIn('premier', { name: 'Cad Bane', subtitle: 'Hostage Taker' }, after)).toBe(
      false,
    );
    expect(
      isSuspendedIn('premier', { name: 'Chimaera', subtitle: 'Reinforcing the Center' }, after),
    ).toBe(false);
  });

  it('suspends Data Vault in Eternal, not Premier', () => {
    const vault = { name: 'Data Vault', subtitle: 'Scarif' };
    expect(isSuspendedIn('eternal', vault, after)).toBe(true);
    expect(isSuspendedIn('premier', vault, after)).toBe(false);
  });

  it('makes a suspended card illegal even in a set that has not rotated', () => {
    const pool = buildCardPool([
      {
        setKey: 'ASH',
        baseCards: [{ Name: 'Neel', Subtitle: 'The Cutest Boy', Set: 'ASH' } as never],
      },
    ]);
    expect(isLegalIn('premier', { ...neel, setKey: 'ASH' }, pool, after)).toBe(false);
    expect(isLegalIn('eternal', { ...neel, setKey: 'ASH' }, pool, after)).toBe(true);
  });

  it('reports a suspension error once per title, without needing a card pool', () => {
    const rows = [
      row({
        role: 'deck',
        setKey: 'ASH',
        baseNumber: 248,
        count: 2,
        name: 'Neel',
        subtitle: 'The Cutest Boy',
      }),
    ];
    const issues = checkDeckLegality(rows, 'premier', undefined, after).issues.filter(
      (i) => i.code === 'suspended',
    );
    expect(issues.map((i) => i.message)).toEqual([
      'Neel - The Cutest Boy is suspended in Premier.',
    ]);
    expect(
      checkDeckLegality(rows, 'eternal', undefined, after).issues.some(
        (i) => i.code === 'suspended',
      ),
    ).toBe(false);
  });
});

describe('Advance rotation warning', () => {
  const schedule = [
    { sets: ['SOR'], effective: '2026-03-01' },
    { sets: ['JTL'], effective: '2027-02-12' },
  ];
  const day = (y: number, m: number, d: number) => new Date(y, m - 1, d);

  it('warns from 60 days out, counting whole days, and not before', () => {
    expect(upcomingRotation(day(2026, 12, 13), schedule)).toBeNull();
    expect(upcomingRotation(day(2026, 12, 14), schedule)).toEqual({
      effective: '2027-02-12',
      daysAway: 60,
    });
    expect(upcomingRotation(day(2027, 2, 11), schedule)?.daysAway).toBe(1);
  });

  it('stops warning once the rotation is in force, and ignores one with no date', () => {
    expect(upcomingRotation(day(2027, 2, 12), schedule)).toBeNull();
    expect(upcomingRotation(day(2026, 12, 20), [{ sets: ['JTL'], effective: null }])).toBeNull();
  });

  it('picks the nearest dated rotation', () => {
    const two = [...schedule, { sets: ['LOF'], effective: '2027-01-10' }];
    expect(upcomingRotation(day(2026, 12, 20), two)?.effective).toBe('2027-01-10');
  });

  describe('per card', () => {
    const jtl = { name: 'Soon Gone', setKey: 'JTL' };
    const pool = buildCardPool([
      {
        setKey: 'JTL',
        baseCards: [{ Name: 'Soon Gone' } as never, { Name: 'Reprinted' } as never],
      },
      { setKey: 'IC27', baseCards: [{ Name: 'Reprinted' } as never] },
      { setKey: 'SOR', baseCards: [{ Name: 'Already Gone' } as never] },
    ]);
    const today = day(2026, 12, 20);

    it('flags a legal card whose only printings rotate on the day', () => {
      expect(rotatesOutSoon('premier', jtl, pool, today, schedule)?.effective).toBe('2027-02-12');
    });

    it('leaves out a reprinted card, a card already gone, and other formats', () => {
      expect(
        rotatesOutSoon('premier', { name: 'Reprinted', setKey: 'JTL' }, pool, today, schedule),
      ).toBeNull();
      expect(
        rotatesOutSoon('premier', { name: 'Already Gone', setKey: 'SOR' }, pool, today, schedule),
      ).toBeNull();
      expect(rotatesOutSoon('eternal', jtl, pool, today, schedule)).toBeNull();
      expect(rotatesOutSoon('twinSuns', jtl, pool, today, schedule)).toBeNull();
    });

    it('says nothing outside the 60-day window', () => {
      expect(rotatesOutSoon('premier', jtl, pool, day(2026, 10, 1), schedule)).toBeNull();
    });
  });
});
