import { describe, expect, it } from 'vitest';

import { parseSetCatalog, toLoadedSet } from '~/domain/catalog';

import {
  boxValue,
  boxValueByNum,
  buildBulkRows,
  compareBulkRows,
  groupBulkRows,
  sectionRarity,
  sortByValue,
  totalValue,
  type BulkRow,
} from './bulkRows';

function row(setKey: string, base: number, type: string, rarity: string, aspects: string[] = []) {
  return {
    setKey,
    base,
    name: `${setKey} ${base}`,
    type,
    rarity,
    aspects,
    inBox: { normal: 1 },
    boxCount: 1,
    inDecks: 0,
    value: 0,
    unpriced: 0,
  } satisfies BulkRow;
}

const label = (r: BulkRow) => `${r.setKey}#${r.base}`;

describe('compareBulkRows', () => {
  it('orders leaders, bases, Legendaries, Rares, Specials, then Commons and Uncommons', () => {
    const rows = [
      row('SOR', 30, 'Unit', 'Common'),
      row('SOR', 20, 'Unit', 'Uncommon'),
      row('SOR', 60, 'Unit', 'Special'),
      row('SOR', 40, 'Unit', 'Rare'),
      row('SOR', 50, 'Event', 'Legendary'),
      row('SOR', 25, 'Base', 'Common', ['Vigilance']),
      row('SOR', 5, 'Leader', 'Rare', ['Vigilance', 'Heroism']),
    ];
    expect(rows.sort(compareBulkRows(['SOR'])).map(label)).toEqual([
      'SOR#5',
      'SOR#25',
      'SOR#50',
      'SOR#40',
      'SOR#60',
      'SOR#20',
      'SOR#30',
    ]);
  });

  it('groups each section by set, oldest first, then by card number', () => {
    const rows = [
      row('SHD', 10, 'Unit', 'Legendary'),
      row('SOR', 90, 'Unit', 'Legendary'),
      row('SOR', 12, 'Unit', 'Legendary'),
      row('SHD', 3, 'Unit', 'Common'),
      row('SOR', 200, 'Unit', 'Uncommon'),
    ];
    expect(rows.sort(compareBulkRows(['SOR', 'SHD'])).map(label)).toEqual([
      'SOR#12',
      'SOR#90',
      'SHD#10',
      'SOR#200',
      'SHD#3',
    ]);
  });

  it('sorts leaders by set, then dual-aspect first, then alphabetically by first aspect', () => {
    const rows = [
      row('SHD', 1, 'Leader', 'Common', ['Aggression', 'Villainy']),
      row('SOR', 2, 'Leader', 'Common', ['Vigilance', 'Villainy']),
      row('SOR', 3, 'Leader', 'Common', ['Aggression', 'Heroism']),
      row('SOR', 4, 'Leader', 'Rare', ['Vigilance', 'Command']),
      row('SOR', 5, 'Leader', 'Rare', ['Command', 'Cunning']),
      row('SOR', 6, 'Leader', 'Rare', ['Heroism']),
      row('SOR', 7, 'Leader', 'Common', ['Cunning', 'Villainy']),
    ];
    expect(rows.sort(compareBulkRows(['SOR', 'SHD'])).map(label)).toEqual([
      'SOR#5', // Command / Cunning
      'SOR#4', // Vigilance / Command
      'SOR#3', // Aggression
      'SOR#7', // Cunning
      'SOR#2', // Vigilance
      'SOR#6', // no primary aspect
      'SHD#1',
    ]);
  });

  it('puts Villainy before Heroism within an aspect, as the sets number them', () => {
    const rows = [
      row('LOF', 18, 'Leader', 'Rare', ['Heroism']),
      row('LOF', 17, 'Leader', 'Rare', ['Villainy']),
      row('TWI', 18, 'Leader', 'Rare', ['Cunning', 'Heroism']),
      row('TWI', 17, 'Leader', 'Rare', ['Cunning', 'Heroism', 'Villainy']),
      row('TWI', 3, 'Leader', 'Rare', ['Vigilance', 'Heroism']),
      row('TWI', 14, 'Leader', 'Rare', ['Cunning', 'Villainy']),
      row('TWI', 1, 'Leader', 'Rare', ['Vigilance', 'Villainy']),
    ];
    expect(rows.sort(compareBulkRows(['TWI', 'LOF'])).map(label)).toEqual([
      'TWI#14',
      'TWI#17',
      'TWI#18',
      'TWI#1',
      'TWI#3',
      'LOF#17',
      'LOF#18',
    ]);
  });
});

describe('groupBulkRows', () => {
  it('splits sorted rows into their non-empty sections, in order', () => {
    const rows = [
      row('SOR', 5, 'Leader', 'Rare', ['Vigilance', 'Heroism']),
      row('SOR', 50, 'Event', 'Legendary'),
      row('SOR', 20, 'Unit', 'Uncommon'),
      row('SOR', 30, 'Unit', 'Common'),
    ].sort(compareBulkRows(['SOR']));
    expect(groupBulkRows(rows).map((s) => [s.label, s.rows.map(label)])).toEqual([
      ['Leaders', ['SOR#5']],
      ['Legendary', ['SOR#50']],
      ['Common & Uncommon', ['SOR#20', 'SOR#30']],
    ]);
  });
});

describe('boxValue', () => {
  const printings = [
    { num: '10', variant: 'normal' as const },
    { num: '310', variant: 'hyperspace' as const },
  ];

  it('prices each printing at its own price', () => {
    const prices = new Map([
      ['10', 0.5],
      ['310', 4],
    ]);
    expect(boxValue({ normal: 2, hyperspace: 1 }, printings, prices)).toEqual({
      value: 5,
      unpriced: 0,
    });
  });

  it('counts unpriced copies apart instead of as $0', () => {
    const prices = new Map([['10', 0.5]]);
    expect(boxValue({ normal: 2, hyperspace: 3 }, printings, prices)).toEqual({
      value: 1,
      unpriced: 3,
    });
    expect(boxValue({ normal: 1 }, printings, undefined)).toEqual({ value: 0, unpriced: 1 });
    expect(boxValue({ foil: 1 }, printings, prices)).toEqual({ value: 0, unpriced: 1 });
  });
});

describe('totalValue and sortByValue', () => {
  const rows = [
    { ...row('SOR', 1, 'Unit', 'Rare'), value: 2, unpriced: 1 },
    { ...row('SOR', 2, 'Unit', 'Rare'), value: 10, unpriced: 0 },
    { ...row('SOR', 3, 'Unit', 'Rare'), value: 2, unpriced: 0 },
  ];

  it('sums value and unpriced copies', () => {
    expect(totalValue(rows)).toEqual({ value: 14, unpriced: 1 });
  });

  it('puts the dearest first and keeps ties in order', () => {
    expect(sortByValue(rows).map(label)).toEqual(['SOR#2', 'SOR#1', 'SOR#3']);
  });
});

describe('sectionRarity', () => {
  it('names the rarity only where every card in the section shares it', () => {
    expect(sectionRarity('legendary')).toBe('Legendary');
    expect(sectionRarity('rare')).toBe('Rare');
    expect(sectionRarity('special')).toBe('Special');
  });

  it('has none for sections that mix rarities', () => {
    expect(sectionRarity('leaders')).toBeUndefined();
    expect(sectionRarity('bases')).toBeUndefined();
    expect(sectionRarity('common')).toBeUndefined();
  });
});

describe('box value with several promos', () => {
  it('prices each promo number at its own price, and an unlisted one apart', () => {
    expect(
      boxValueByNum(
        [
          { num: 'P25-95', count: 1 },
          { num: 'G25-2', count: 2 },
          { num: 'X1-1', count: 1 },
        ],
        new Map([
          ['P25-95', 48],
          ['G25-2', 0.5],
        ]),
      ),
    ).toEqual({ value: 49, unpriced: 1 });
  });
});

describe('buildBulkRows values promos by exact number', () => {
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
          ],
        },
      ],
    }),
    new Map([
      ['P25-95', 48],
      ['G25-2', 0.5],
    ]),
  );
  const own = (num: string, variant: 'promo', count: number) => ({
    setKey: 'LOF' as const,
    base: 39,
    num,
    variant,
    count,
    bulk: count,
  });

  it('prices a box promo at its own number, not the first number’s', () => {
    const [row] = buildBulkRows(
      [own('G25-2', 'promo', 2)],
      { customDecks: [], preconOwnership: {} },
      new Map([['LOF', lof]]),
      ['LOF'],
    );
    expect(row).toMatchObject({ boxCount: 2, value: 1, unpriced: 0 });
  });

  it('sums two promos of one card in the box', () => {
    const [row] = buildBulkRows(
      [own('P25-95', 'promo', 1), own('G25-2', 'promo', 2)],
      { customDecks: [], preconOwnership: {} },
      new Map([['LOF', lof]]),
      ['LOF'],
    );
    expect(row).toMatchObject({ boxCount: 3, value: 49 });
  });
});
