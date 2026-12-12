import { describe, expect, it } from 'vitest';

import type { CatalogCard } from './catalog';
import {
  binderCount,
  cardValue,
  collectionStatus,
  homesOf,
  indexOwnership,
  pocketByNum,
  pocketRoom as roomFor,
  pullableHomes,
  NO_HOMES,
  neededCount,
  ownedFor,
  quotaForCard,
  pocketCounts,
  boxCounts,
  pocketRoom,
  spillToBulk,
  takeVariants,
} from './ownership';

const droid: CatalogCard = {
  base: 59,
  name: '2-1B Surgical Droid',
  type: 'Unit',
  aspects: ['Vigilance'],
  printings: [
    { num: '059', variant: 'normal' },
    { num: '059F', variant: 'foil' },
    { num: '324', variant: 'hyperspace' },
    { num: '324F', variant: 'hyperspace-foil' },
  ],
};

describe('quotaForCard', () => {
  it('gives units a playset of three and leaders/bases one', () => {
    expect(quotaForCard({ type: 'Unit' })).toBe(3);
    expect(quotaForCard({ type: 'Event' })).toBe(3);
    expect(quotaForCard({ type: 'Leader' })).toBe(1);
    expect(quotaForCard({ type: 'Base' })).toBe(1);
  });

  it('honours a per-card override', () => {
    // Swarming Vulture Droid allows 15.
    expect(quotaForCard({ type: 'Unit', maxCopies: 15 })).toBe(15);
  });
});

describe('binder vs collection', () => {
  it('caps the binder at the playset', () => {
    expect(binderCount(5, 3)).toBe(3);
    expect(binderCount(2, 3)).toBe(2);
  });

  it('reports what is still needed to finish a playset', () => {
    expect(neededCount(0, 3)).toBe(3);
    expect(neededCount(2, 3)).toBe(1);
    // Owning spares never reports a negative need.
    expect(neededCount(5, 3)).toBe(0);
  });

  it('classifies collection status', () => {
    expect(collectionStatus(0, 3)).toBe('none');
    expect(collectionStatus(1, 3)).toBe('partial');
    expect(collectionStatus(3, 3)).toBe('complete');
    expect(collectionStatus(4, 3)).toBe('complete');
  });
});

describe('indexOwnership', () => {
  it('sums printings of the same card into one total', () => {
    const index = indexOwnership([
      { base: 59, variant: 'normal', count: 2 },
      { base: 59, variant: 'hyperspace', count: 1 },
      { base: 1, variant: 'normal', count: 1 },
    ]);

    expect(index.get(59)).toEqual({ total: 3, byVariant: { normal: 2, hyperspace: 1 } });
    expect(index.get(1)).toEqual({ total: 1, byVariant: { normal: 1 } });
  });

  it('splits promos by exact number, and only where that matters', () => {
    const index = indexOwnership([
      { base: 39, num: '039', variant: 'normal', count: 1 },
      { base: 39, num: 'P25-95', variant: 'promo', count: 1 },
      { base: 39, num: 'G25-2', variant: 'promo', count: 2 },
      { base: 59, num: '059', variant: 'normal', count: 1 },
    ]);
    // Both promos are "promo" to the pocket maths, and the split is kept beside it.
    expect(index.get(39)!.byVariant).toEqual({ normal: 1, promo: 3 });
    expect(index.get(39)!.byNum).toEqual({ '039': 1, 'P25-95': 1, 'G25-2': 2 });
    // An ordinary card carries no per-number detail.
    expect(index.get(59)!.byNum).toBeUndefined();
  });

  it('keeps totals above the quota rather than clamping', () => {
    const index = indexOwnership([
      { base: 59, variant: 'normal', count: 3 },
      { base: 59, variant: 'foil', count: 2 },
    ]);
    expect(index.get(59)!.total).toBe(5);
    expect(binderCount(index.get(59)!.total, 3)).toBe(3);
  });

  it('ignores non-positive rows', () => {
    expect(indexOwnership([{ base: 59, variant: 'normal', count: 0 }]).size).toBe(0);
  });

  it('returns an empty record for cards you own none of', () => {
    const index = indexOwnership([]);
    expect(ownedFor(index, 59)).toEqual({ total: 0, byVariant: {} });
    expect(ownedFor(index, undefined)).toEqual({ total: 0, byVariant: {} });
  });
});

describe('cardValue', () => {
  const prices = new Map([
    ['059', 0.05],
    ['059F', 0.4],
    ['324', 0.24],
    ['324F', 1.8],
  ]);

  it('values each printing at its own price', () => {
    const counts = { total: 3, byVariant: { normal: 1, foil: 1, 'hyperspace-foil': 1 } };
    expect(cardValue(counts, droid, prices)).toBeCloseTo(0.05 + 0.4 + 1.8, 5);
  });

  it('does not price every copy at the Normal rate, as the legacy app did', () => {
    const allNormal = { total: 3, byVariant: { normal: 3 } };
    const oneOfEach = { total: 3, byVariant: { normal: 1, foil: 1, 'hyperspace-foil': 1 } };
    expect(cardValue(allNormal, droid, prices)).toBeLessThan(cardValue(oneOfEach, droid, prices));
  });

  it('is zero when nothing is owned, and tolerates an unpriced printing', () => {
    expect(cardValue({ total: 0, byVariant: {} }, droid, prices)).toBe(0);
    expect(cardValue({ total: 1, byVariant: { normal: 1 } }, droid, new Map())).toBe(0);
  });
});

describe('pocketCounts', () => {
  const counts = {
    total: 6,
    byVariant: {
      normal: 2,
      hyperspace: 1,
      'hyperspace-foil': 1,
      prestige: 1,
      'prestige-serialized': 1,
    },
  };

  it('removes exactly the printings out in decks', () => {
    const pocket = pocketCounts(counts, {
      binder: { prestige: 1, 'hyperspace-foil': 1 },
      bulk: {},
    });
    expect(pocket.byVariant).toMatchObject({
      prestige: 0,
      'hyperspace-foil': 0,
      hyperspace: 1,
      normal: 2,
    });
    expect(pocket.total).toBe(4);
  });

  it('changes nothing when no copies are out', () => {
    expect(pocketCounts(counts, { binder: {}, bulk: {} })).toEqual(counts);
  });

  it('leaves out bulk-box copies, and counts what is in the box apart', () => {
    const withBulk = { ...counts, bulkByVariant: { normal: 2 } };
    const held = { binder: {}, bulk: { normal: 1 } };
    expect(pocketCounts(withBulk, held).total).toBe(4);
    expect(boxCounts(withBulk, held)).toEqual({ normal: 1 });
  });
});

describe('takeVariants', () => {
  it('takes the most valuable first and never a Prestige Serialized', () => {
    const available = { normal: 2, hyperspace: 1, prestige: 1, 'prestige-serialized': 1 };
    expect(takeVariants(available, 2)).toEqual({ prestige: 1, hyperspace: 1 });
    expect(takeVariants(available, 10)).toEqual({ prestige: 1, hyperspace: 1, normal: 2 });
  });
});

describe('pocketRoom', () => {
  it('has room until the pocket holds its quota', () => {
    expect(pocketRoom({ normal: 2 }, 3, 'normal')).toEqual({ kind: 'room' });
    expect(pocketRoom({}, 1, 'normal')).toEqual({ kind: 'room' });
  });

  it('sends a copy no better than the weakest in the pocket to bulk', () => {
    expect(pocketRoom({ normal: 3 }, 3, 'normal')).toEqual({ kind: 'full' });
    expect(pocketRoom({ hyperspace: 2, normal: 1 }, 3, 'normal')).toEqual({ kind: 'full' });
    expect(pocketRoom({ hyperspace: 3 }, 3, 'foil')).toEqual({ kind: 'full' });
  });

  it('offers to swap out the weakest copy for a better one', () => {
    // Your example: 2 Hyperspace and 1 Normal, then a Hyperspace Foil.
    expect(pocketRoom({ hyperspace: 2, normal: 1 }, 3, 'hyperspace-foil')).toEqual({
      kind: 'upgrade',
      replaces: 'normal',
    });
    expect(pocketRoom({ normal: 1 }, 1, 'prestige-serialized')).toEqual({
      kind: 'upgrade',
      replaces: 'normal',
    });
  });

  it('judges only the copies the binder shows, not the spares beyond them', () => {
    // Three Hyperspace fill the pocket; the spare Normal is not "in the binder".
    expect(pocketRoom({ hyperspace: 3, normal: 1 }, 3, 'foil')).toEqual({ kind: 'full' });
    expect(pocketRoom({ hyperspace: 3, normal: 1 }, 3, 'hyperspace-foil')).toEqual({
      kind: 'upgrade',
      replaces: 'hyperspace',
    });
  });
});

describe('bulk box', () => {
  const row = (variant: 'normal' | 'hyperspace' | 'prestige', count: number, bulk?: number) => ({
    base: 59,
    variant,
    count,
    ...(bulk !== undefined && { bulk }),
  });

  it('indexes bulk copies apart from the total', () => {
    const index = indexOwnership([row('normal', 3, 2), row('hyperspace', 1)]);
    expect(ownedFor(index, 59)).toEqual({
      total: 4,
      byVariant: { normal: 3, hyperspace: 1 },
      bulkByVariant: { normal: 2 },
    });
  });

  it('spills the weakest binder copies beyond the playset', () => {
    const rows = [row('prestige', 1), row('normal', 3), row('hyperspace', 1)];
    expect(spillToBulk(rows, 3)).toEqual([
      row('prestige', 1),
      row('normal', 3, 2),
      row('hyperspace', 1),
    ]);
  });

  it('counts copies already in bulk as out of the binder, and never brings them back', () => {
    expect(spillToBulk([row('normal', 4, 1), row('hyperspace', 1)], 3)).toEqual([
      row('normal', 4, 2),
      row('hyperspace', 1),
    ]);
    expect(spillToBulk([row('normal', 3, 3)], 3)).toEqual([row('normal', 3, 3)]);
  });

  it('leaves copies out in decks alone, and does not count them toward the playset', () => {
    // A Leader: its Normal is in a deck, so the pocket holds only the two Hyperspace copies.
    const rows = [row('normal', 1), row('hyperspace', 2)];
    expect(spillToBulk(rows, 1, { normal: 1 })).toEqual([
      row('normal', 1),
      row('hyperspace', 2, 1),
    ]);
  });
});

describe('unhoused copies', () => {
  const row = (
    variant: 'normal' | 'hyperspace' | 'prestige',
    count: number,
    bulk?: number,
    unhoused?: number,
  ) => ({
    base: 59,
    variant,
    count,
    ...(bulk !== undefined && { bulk }),
    ...(unhoused !== undefined && { unhoused }),
  });

  it('indexes them apart from the total, the binder and the bulk box', () => {
    const index = indexOwnership([row('normal', 5, 1, 2), row('hyperspace', 1)]);
    expect(ownedFor(index, 59)).toEqual({
      total: 6,
      byVariant: { normal: 5, hyperspace: 1 },
      bulkByVariant: { normal: 1 },
      unhousedByVariant: { normal: 2 },
    });
  });

  it('leaves them out of the binder pocket and out of the bulk box', () => {
    const counts = ownedFor(indexOwnership([row('normal', 5, 1, 2)]), 59);
    expect(homesOf(counts)).toEqual({ binder: { normal: 2 }, bulk: { normal: 1 } });
    expect(pocketCounts(counts, NO_HOMES).byVariant).toEqual({ normal: 2 });
    expect(boxCounts(counts, NO_HOMES)).toEqual({ normal: 1 });
  });

  it('never counts more unhoused than are left after the bulk box', () => {
    const counts = ownedFor(indexOwnership([row('normal', 3, 2, 5)]), 59);
    expect(counts.unhousedByVariant).toEqual({ normal: 1 });
    expect(homesOf(counts).binder).toEqual({ normal: 0 });
  });

  it('does not count them toward the playset, and does not spill them', () => {
    // Three Normal copies are in the pocket; the four unhoused ones are waiting.
    expect(spillToBulk([row('normal', 7, undefined, 4)], 3)).toEqual([
      row('normal', 7, undefined, 4),
    ]);
    // With the pocket over its playset, the spill takes from the pocket's copies only.
    expect(spillToBulk([row('normal', 6, undefined, 1)], 3)).toEqual([row('normal', 6, 2, 1)]);
  });

  it('changes nothing for rows that have none', () => {
    expect(ownedFor(indexOwnership([row('normal', 3, 1)]), 59).unhousedByVariant).toBeUndefined();
  });
});

describe('pocketByNum (the promos of one card, by number)', () => {
  const order = [
    { num: 'P25-95', variant: 'promo' as const },
    { num: 'G25-2', variant: 'promo' as const },
  ];
  const counts = indexOwnership([
    { base: 39, num: 'P25-95', variant: 'promo', count: 2 },
    { base: 39, num: 'G25-2', variant: 'promo', count: 1, bulk: 1 },
  ]).get(39)!;

  it('counts what is in the binder for each number, leaving bulk out', () => {
    expect(pocketByNum(counts, { promo: 2 }, order)).toEqual({ 'P25-95': 2, 'G25-2': 0 });
  });

  it('takes the decks’ copies off the first numbers, since a deck does not say which', () => {
    expect(pocketByNum(counts, { promo: 1 }, order)).toEqual({ 'P25-95': 1, 'G25-2': 0 });
    expect(pocketByNum(counts, { promo: 0 }, order)).toEqual({ 'P25-95': 0, 'G25-2': 0 });
  });
});

describe('printings kept out of decks', () => {
  const index = indexOwnership([
    { base: 39, num: 'P25-95', variant: 'promo', count: 2, bulk: 1, keepOut: true },
    { base: 39, num: 'G25-2', variant: 'promo', count: 2 },
    { base: 39, num: '039', variant: 'normal', count: 1 },
  ]).get(39)!;

  it('records which printings are kept out, and the copies by home', () => {
    expect(index.keepOutNums).toEqual(['P25-95']);
    expect(index.keptOut).toEqual({ binder: { promo: 1 }, bulk: { promo: 1 } });
  });

  it('leaves them out of what a build can pull, though they are still owned', () => {
    expect(index.byVariant.promo).toBe(4);
    const pullable = pullableHomes(index);
    expect(pullable.binder).toEqual({ promo: 2, normal: 1 });
    expect(pullable.bulk.promo ?? 0).toBe(0);
  });

  it('says nothing for a card with none kept out', () => {
    const plain = indexOwnership([{ base: 1, variant: 'normal', count: 1 }]).get(1)!;
    expect(plain.keptOut).toBeUndefined();
    expect(pullableHomes(plain)).toEqual({ binder: { normal: 1 }, bulk: {} });
  });

  it('never picks a fixed copy to displace', () => {
    // A full pocket of three Normals: a Foil displaces one, unless they are all fixed.
    expect(roomFor({ normal: 3 }, 3, 'foil')).toEqual({ kind: 'upgrade', replaces: 'normal' });
    expect(roomFor({ normal: 3 }, 3, 'foil', { normal: 3 })).toEqual({ kind: 'full' });
    expect(roomFor({ normal: 2, hyperspace: 1 }, 3, 'foil', { hyperspace: 1 })).toEqual({
      kind: 'upgrade',
      replaces: 'normal',
    });
  });
});

describe('cardValue with several promos', () => {
  const sidious: CatalogCard = {
    base: 9,
    name: 'Sidious',
    aspects: [],
    printings: [
      { num: '009', variant: 'normal' },
      { num: 'P25-95', variant: 'promo', aliases: ['G25-2'] },
    ],
  };
  const prices = new Map([
    ['009', 0.1],
    ['P25-95', 48],
    ['G25-2', 0.5],
  ]);

  it('values each promo at its own number’s price', () => {
    const counts = indexOwnership([
      { base: 9, num: 'P25-95', variant: 'promo', count: 1 },
      { base: 9, num: 'G25-2', variant: 'promo', count: 2 },
    ]).get(9)!;
    expect(cardValue(counts, sidious, prices)).toBeCloseTo(48 + 2 * 0.5, 5);
  });

  it('does not value a promo held under the other number at the first one’s price', () => {
    const counts = indexOwnership([{ base: 9, num: 'G25-2', variant: 'promo', count: 1 }]).get(9)!;
    expect(cardValue(counts, sidious, prices)).toBeCloseTo(0.5, 5);
  });

  it('values an unpriced promo number at nothing, not at a sibling’s price', () => {
    const counts = indexOwnership([{ base: 9, num: 'G25-2', variant: 'promo', count: 1 }]).get(9)!;
    expect(cardValue(counts, sidious, new Map([['P25-95', 48]]))).toBe(0);
  });

  it('is unchanged for a card without promos', () => {
    const counts = indexOwnership([{ base: 9, num: '009', variant: 'normal', count: 3 }]).get(9)!;
    expect(cardValue(counts, sidious, prices)).toBeCloseTo(0.3, 5);
  });
});
