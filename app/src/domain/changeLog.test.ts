import { describe, expect, it } from 'vitest';

import {
  changeKind,
  deckLines,
  diffLibraries,
  entriesToPrune,
  groupEntries,
  mergeSyncGroups,
  ownedLines,
  ownedSnap,
  sameOwned,
  summarizeGroup,
  type ChangeEntry,
} from './changeLog';
import type { SavedDeck } from './decks';

const snap = (extra = {}) =>
  ownedSnap({
    id: 'LOF:096',
    setKey: 'LOF',
    base: 96,
    num: '096',
    variant: 'normal',
    count: 1,
    ...extra,
  });

const ref = { setKey: 'LOF', baseNumber: 1, count: 1 };
const deck = (extra: Partial<SavedDeck> = {}): SavedDeck => ({
  leader: ref,
  base: ref,
  mainDeck: [],
  sideboard: [],
  id: 'd1',
  name: 'Obi-Wan',
  createdAt: 'x',
  updatedAt: 'x',
  physical: false,
  copies: 1,
  sourceText: '',
  constructed: false,
  pulledCards: [],
  ...extra,
});

describe('owned changes', () => {
  it('ignores the timestamp and falsy extras', () => {
    expect(sameOwned(snap(), ownedSnap({ ...snap(), bulk: 0, updatedAt: 9 } as never))).toBe(true);
    expect(sameOwned(snap(), snap({ count: 2 }))).toBe(false);
  });

  it('describes counts, homes and flags', () => {
    expect(ownedLines(snap(), snap({ count: 3, bulk: 1, keepOut: true }))).toEqual([
      'copies 1 → 3',
      'in bulk box 0 → 1',
      'kept out of decks',
    ]);
    expect(ownedLines(null, snap())).toEqual(['copies 0 → 1']);
    expect(ownedLines(snap(), null)).toEqual(['copies 1 → 0']);
  });
});

describe('deck changes', () => {
  it('shows which printing a built deck holds, the case that was hard to see', () => {
    const before = deck({
      constructed: true,
      pulledCards: [{ setKey: 'LOF', baseNumber: 96, count: 1, variants: { normal: 1 } }],
    });
    const after = deck({
      constructed: true,
      pulledCards: [
        { setKey: 'LOF', baseNumber: 96, count: 1, variants: { 'hyperspace-foil': 1 } },
      ],
    });
    const lines = deckLines(before, after).map((l) => l.text);
    expect(lines).toContain('holds Normal 1 → 0');
    expect(lines.some((t) => /^holds .*Foil.* 0 → 1$/.test(t))).toBe(true);
  });

  it('describes build, rename, and creation or deletion', () => {
    expect(deckLines(null, deck()).map((l) => l.text)).toEqual(['deck created']);
    expect(deckLines(deck(), null).map((l) => l.text)).toEqual(['deck deleted']);
    expect(
      deckLines(deck(), deck({ name: 'Kenobi', constructed: true })).map((l) => l.text),
    ).toEqual(['renamed from "Obi-Wan"', 'built from the binder']);
  });

  it('finds decks that differ between two libraries, ignoring updatedAt', () => {
    const lib = (...decks: SavedDeck[]) =>
      JSON.stringify({ customDecks: decks, preconOwnership: {} });
    const changes = diffLibraries(
      lib(deck(), deck({ id: 'd2', name: 'Gone' })),
      lib(deck({ updatedAt: 'later' }), deck({ id: 'd3', name: 'New' })),
    );
    expect(changes.map((c) => c.id).sort()).toEqual(['d2', 'd3']);
  });
});

describe('groups and pruning', () => {
  const entry = (id: string, groupId: string, at: number): ChangeEntry => ({
    id,
    at,
    groupId,
    source: 'Bulk change',
    area: 'inventory',
    key: id,
    before: null,
    after: null,
  });

  it('groups entries newest group first, entries oldest first', () => {
    const groups = groupEntries([entry('a', 'g1', 1), entry('b', 'g2', 5), entry('c', 'g1', 3)]);
    expect(groups.map((g) => g.groupId)).toEqual(['g2', 'g1']);
    expect(groups[1]!.entries.map((e) => e.id)).toEqual(['a', 'c']);
  });

  it('prunes by age and by cap', () => {
    const DAY = 86_400_000;
    const now = 200 * DAY;
    const rows = [
      { id: 'old', at: now - 100 * DAY },
      { id: 'a', at: now - 1 },
      { id: 'b', at: now - 2 },
      { id: 'c', at: now - 3 },
    ];
    expect(entriesToPrune(rows, now)).toEqual(['old']);
    expect(entriesToPrune(rows, now, { cap: 2 })).toEqual(['c', 'old']);
  });
});

describe('changeKind', () => {
  const kind = (before: ReturnType<typeof snap> | null, after: ReturnType<typeof snap> | null) =>
    changeKind({ area: 'inventory', before, after });

  it('calls more copies added, fewer removed, and the same copies elsewhere moved', () => {
    expect(kind(null, snap())).toBe('added');
    expect(kind(snap(), snap({ count: 3 }))).toBe('added');
    expect(kind(snap({ count: 2 }), snap())).toBe('removed');
    expect(kind(snap(), null)).toBe('removed');
    expect(kind(snap(), snap({ bulk: 1 }))).toBe('moved');
    expect(kind(snap({ unhoused: 1 }), snap())).toBe('moved');
    expect(kind(snap(), snap({ keepOut: true }))).toBe('other');
  });

  it('treats a created deck as added, a deleted one as removed, an edit as other', () => {
    expect(changeKind({ area: 'decks', before: null, after: deck() })).toBe('added');
    expect(changeKind({ area: 'decks', before: deck(), after: null })).toBe('removed');
    expect(changeKind({ area: 'decks', before: deck(), after: deck({ name: 'x' }) })).toBe('other');
  });
});

describe('summarizeGroup', () => {
  const row = (extra = {}) => ({
    area: 'inventory' as const,
    before: null as ReturnType<typeof snap> | null,
    after: snap() as ReturnType<typeof snap> | null,
    ...extra,
  });

  it('counts copies added, not rows', () => {
    const entries = [row({ after: snap({ count: 3 }) }), row({ after: snap({ count: 2 }) })];
    expect(summarizeGroup(entries)).toBe('5 cards added');
    expect(summarizeGroup([row()])).toBe('1 card added');
  });

  it('says where put-away copies went', () => {
    const waiting = snap({ count: 4, unhoused: 4 });
    const entries = [
      row({ before: waiting, after: snap({ count: 4, unhoused: 1 }) }),
      row({ before: waiting, after: snap({ count: 4, bulk: 4 }) }),
    ];
    expect(summarizeGroup(entries)).toBe('3 cards to binders, 4 to bulk');
  });

  it('counts removals, decks and flags', () => {
    const gone = row({ before: snap({ count: 2 }), after: null });
    const flag = row({ before: snap(), after: snap({ keepOut: true }) });
    const made = { area: 'decks' as const, before: null, after: deck() };
    expect(summarizeGroup([gone, flag, made])).toBe(
      '2 cards removed, 1 deck created, 1 card kept out of decks',
    );
    const built = {
      area: 'decks' as const,
      before: deck(),
      after: deck({ constructed: true } as never),
    };
    const apart = { area: 'decks' as const, before: built.after, after: deck() };
    const edit = { area: 'decks' as const, before: deck(), after: deck({ name: 'New' }) };
    expect(summarizeGroup([built, apart, edit])).toBe(
      '1 deck built from the binder, 1 deck taken apart, 1 deck edited',
    );
    expect(summarizeGroup([])).toBe('');
  });
});

describe('mergeSyncGroups', () => {
  const g = (groupId: string, at: number, source = 'Sync from another device') =>
    ({ groupId, source, at, entries: [{ id: groupId, at }] }) as never;

  it('joins sync batches seconds apart, but not other causes or far-apart syncs', () => {
    const merged = mergeSyncGroups([
      g('a', 1_000_000),
      g('b', 990_000),
      g('c', 980_000, 'Intake'),
      g('d', 100_000),
    ]);
    expect(merged.map((m) => [m.groupId, m.entries.length])).toEqual([
      ['a', 2],
      ['c', 1],
      ['d', 1],
    ]);
  });
});
