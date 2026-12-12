import { describe, expect, it } from 'vitest';

import {
  diffDecks,
  diffInventory,
  pointsToPrune,
  signature,
  summarize,
  type PointKind,
  type PointRow,
} from './restorePoints';

const row = (num: string, count: number, extra: Partial<PointRow> = {}): PointRow => ({
  id: `SOR:${num}`,
  setKey: 'SOR',
  base: Number(num),
  num,
  variant: 'normal',
  count,
  updatedAt: 1,
  ...extra,
});

const ref = { setKey: 'SOR', baseNumber: 1, count: 1 };
const deck = (id: string, name: string, extra = {}) => ({
  leader: ref,
  base: ref,
  mainDeck: [],
  sideboard: [],
  id,
  name,
  createdAt: 'x',
  updatedAt: 'x',
  physical: false,
  copies: 1,
  sourceText: '',
  constructed: false,
  ...extra,
});
const library = (...decks: ReturnType<typeof deck>[]) =>
  JSON.stringify({ customDecks: decks, preconOwnership: {} });

describe('summarize', () => {
  it('counts printings, copies and decks', () => {
    expect(
      summarize({
        owned: [row('1', 3), row('2', 0), row('3', 1)],
        decksJson: library(deck('a', 'A')),
      }),
    ).toEqual({ printings: 2, copies: 4, decks: 1 });
  });
});

describe('signature', () => {
  it('ignores order and timestamps, and notices a count change', () => {
    const a = signature({ owned: [row('1', 1), row('2', 2)], decksJson: null });
    const b = signature({
      owned: [row('2', 2, { updatedAt: 99 }), row('1', 1)],
      decksJson: null,
    });
    expect(a).toBe(b);
    expect(signature({ owned: [row('1', 1), row('2', 3)], decksJson: null })).not.toBe(a);
    expect(signature({ owned: [row('1', 1), row('2', 2, { bulk: 1 })], decksJson: null })).not.toBe(
      a,
    );
  });
});

describe('diffInventory', () => {
  it('lists what restoring would add, remove and change', () => {
    const now = [row('1', 1), row('2', 2), row('4', 1)];
    const point = [row('1', 1), row('2', 5), row('3', 2)];
    const diff = diffInventory(now, point);
    expect(diff.added.map((c) => [c.num, c.to])).toEqual([['3', 2]]);
    expect(diff.removed.map((c) => [c.num, c.from])).toEqual([['4', 1]]);
    expect(diff.changed.map((c) => [c.num, c.from, c.to])).toEqual([['2', 2, 5]]);
    expect(diff.copiesDelta).toBe(2 + 3 - 1);
  });

  it('sees a moved home as a change even when the count is the same', () => {
    const diff = diffInventory([row('1', 2)], [row('1', 2, { bulk: 1 })]);
    expect(diff.changed).toHaveLength(1);
    expect(diff.copiesDelta).toBe(0);
  });

  it('is empty when nothing differs', () => {
    const diff = diffInventory([row('1', 2)], [row('1', 2, { updatedAt: 5 })]);
    expect([diff.added, diff.removed, diff.changed]).toEqual([[], [], []]);
  });
});

describe('diffDecks', () => {
  it('names decks that would come back, go, or revert', () => {
    const now = library(deck('a', 'Kept'), deck('b', 'Edited', { copies: 2 }), deck('c', 'New'));
    const point = library(deck('a', 'Kept'), deck('b', 'Edited'), deck('d', 'Old'));
    expect(diffDecks(now, point)).toEqual({
      added: ['Old'],
      removed: ['New'],
      changed: ['Edited'],
    });
  });
});

describe('pointsToPrune', () => {
  const DAY = 86_400_000;
  const NOW = 100 * DAY;
  const at = (id: string, daysAgo: number, kind: PointKind = 'auto') => ({
    id,
    createdAt: NOW - daysAgo * DAY,
    kind,
  });

  it('keeps everything while the history is small', () => {
    expect(pointsToPrune([at('a', 0), at('b', 1), at('c', 2)], NOW)).toEqual([]);
  });

  it('thins old points to one per day, then per week, and drops the rest', () => {
    const many = Array.from({ length: 60 }, (_, i) => at(`p${i}`, i * 0.5));
    const doomed = new Set(pointsToPrune(many, NOW));
    const kept = many.filter((p) => !doomed.has(p.id));
    expect(kept.length).toBeLessThan(many.length);
    expect(kept.some((p) => p.id === 'p0')).toBe(true);
    // Nothing older than the weekly window survives.
    expect(kept.every((p) => NOW - p.createdAt < 28 * DAY)).toBe(true);
  });

  it('never prunes manual points under the cap, and caps them after', () => {
    const manual = Array.from({ length: 22 }, (_, i) => at(`m${i}`, 60 + i, 'manual'));
    const doomed = pointsToPrune(manual, NOW);
    expect(doomed).toEqual(['m20', 'm21']);
  });
});
