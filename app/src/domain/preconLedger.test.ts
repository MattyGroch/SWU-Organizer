import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  applyConstruct,
  deckStatus,
  inBoxCounts,
  inPlace,
  planConstruct,
  type HomeLookup,
} from './deckBuild';
import {
  preconDeckId,
  withPrecons,
  withoutPrecons,
  type DeckLibrary,
  type SavedDeck,
} from './decks';
import {
  firstNormalPrinting,
  planPreconBackfill,
  planPreconTick,
  planPreconUntick,
  unledgeredPrecons,
  type FirstPrinting,
} from './preconLedger';
import { parseDeckLibrary } from './decks';
import type { PreconCatalogEntry } from './precons';

const ref = (baseNumber: number, count: number) => ({ setKey: 'SOR', baseNumber, count });

/** Leader #1, base #19, 3x #33, 2x #50. */
const PRECON: PreconCatalogEntry = {
  key: 'sor-test',
  label: 'Test Precon',
  setKey: 'SOR',
  aspect: 'Heroism',
  file: 'sor-test.json',
  contents: {
    leader: ref(1, 1),
    base: ref(19, 1),
    mainDeck: [ref(33, 3), ref(50, 2)],
    sideboard: [],
  },
};
const PRECON_ID = preconDeckId(PRECON.key);

function deck(id: string, over: Partial<SavedDeck> = {}): SavedDeck {
  return {
    id,
    name: id.toUpperCase(),
    createdAt: '',
    updatedAt: '',
    physical: false,
    copies: 1,
    sourceText: '',
    constructed: false,
    pulledCards: [],
    leader: ref(2, 1),
    base: ref(20, 1),
    mainDeck: [ref(50, 2)],
    sideboard: [],
    ...over,
  };
}

// Printing numbers equal base numbers here, except card 33, whose first printing is 133.
const first: FirstPrinting = (_set, base) => (base === 33 ? '133' : String(base));
const binder =
  (counts: Record<number, number>): HomeLookup =>
  (_setKey, base) => ({ binder: { normal: counts[base] ?? 0 }, bulk: {} });

const ticked = (...decks: SavedDeck[]): DeckLibrary => ({
  customDecks: decks,
  preconOwnership: { [PRECON.key]: 1 },
});
const NOW = '2026-12-13T00:00:00.000Z';
const plan = (lib: DeckLibrary, f: FirstPrinting = first) =>
  planPreconBackfill(lib, [PRECON], f, NOW);

/** B has its leader and base from the binder and borrows both #50s from the precon. */
function lent(): DeckLibrary {
  const b = deck('b');
  const lib = withPrecons(ticked(b), [PRECON]);
  const line = planConstruct(b, lib, binder({ 2: 1, 20: 1 }), false).find(
    (l) => l.baseNumber === 50,
  )!;
  return withoutPrecons(
    applyConstruct(
      lib,
      'b',
      [ref(2, 1), ref(20, 1)],
      [{ deckId: PRECON_ID, setKey: 'SOR', baseNumber: 50, count: line.fromDecks[0]!.available }],
      binder({ 2: 1, 20: 1 }),
    ),
  );
}

describe('planPreconBackfill', () => {
  it('adds a sealed precon list under each first printing, and the deck holds it', () => {
    const result = plan(ticked());
    expect(result.ownedAdds).toEqual([
      { setKey: 'SOR', base: 1, num: '1', count: 1 },
      { setKey: 'SOR', base: 19, num: '19', count: 1 },
      { setKey: 'SOR', base: 33, num: '133', count: 3 },
      { setKey: 'SOR', base: 50, num: '50', count: 2 },
    ]);
    expect(result.precons).toEqual([{ key: PRECON.key, label: 'Test Precon', cards: 7, lent: 0 }]);
    const stored = result.library.customDecks.find((d) => d.id === PRECON_ID)!;
    expect(stored).toMatchObject({ inLedger: true, createdAt: NOW, constructed: true });
    const seen = withPrecons(result.library, [PRECON]);
    const precon = seen.customDecks.find((d) => d.id === PRECON_ID)!;
    expect([...inBoxCounts(precon, seen)]).toEqual([
      ['SOR:1', 1],
      ['SOR:19', 1],
      ['SOR:33', 3],
      ['SOR:50', 2],
    ]);
    expect(deckStatus(precon, seen, binder({}))).toEqual({ state: 'complete' });
  });

  it('turns lent copies into ordinary pulls without counting them twice', () => {
    const before = lent();
    const result = plan(before);
    const seen = withPrecons(result.library, [PRECON]);
    const b = seen.customDecks.find((d) => d.id === 'b')!;
    expect(b.borrowed).toBeUndefined();
    expect(inBoxCounts(b, seen).get('SOR:50')).toBe(2);
    expect(result.precons[0]).toMatchObject({ cards: 7, lent: 2 });

    // The precon's box has everything but the lent #50s, so it reads as incomplete.
    const precon = seen.customDecks.find((d) => d.id === PRECON_ID)!;
    expect(inBoxCounts(precon, seen).get('SOR:50')).toBeUndefined();
    expect(deckStatus(precon, seen, binder({})).state).toBe('partial');

    // Loose cards in place are exactly what they were: the list was added once and held once.
    const loose = { 1: 0, 2: 1, 19: 0, 20: 1, 33: 0, 50: 0 };
    const homesBefore = binder(loose);
    const added = new Map(result.ownedAdds.map((a) => [a.base, a.count]));
    const homesAfter: HomeLookup = (_setKey, base) => ({
      binder: { normal: (loose[base as keyof typeof loose] ?? 0) + (added.get(base) ?? 0) },
      bulk: {},
    });
    const withBefore = withPrecons(before, [PRECON]);
    for (const base of [1, 2, 19, 20, 33, 50]) {
      expect(inPlace(homesAfter, seen)('SOR', base).binder.normal ?? 0).toBe(
        inPlace(homesBefore, withBefore)('SOR', base).binder.normal ?? 0,
      );
    }
  });

  it('keeps other loans, and any card the precon already had refilled from the binder', () => {
    const base = lent();
    const stored = base.customDecks.map((d) =>
      d.id === 'b'
        ? {
            ...d,
            borrowed: [
              ...d.borrowed!,
              { preconKey: 'other', setKey: 'SOR', baseNumber: 9, count: 1 },
            ],
          }
        : d,
    );
    const refilled = [
      ...stored,
      deck(PRECON_ID, { precon: PRECON.key, constructed: true, pulledCards: [ref(33, 1)] }),
    ];
    const result = plan({ ...base, customDecks: refilled });
    const b = result.library.customDecks.find((d) => d.id === 'b')!;
    expect(b.borrowed).toEqual([{ preconKey: 'other', setKey: 'SOR', baseNumber: 9, count: 1 }]);
    const precon = result.library.customDecks.find((d) => d.id === PRECON_ID)!;
    expect(precon.pulledCards.find((r) => r.baseNumber === 33)).toMatchObject({
      count: 4,
      variants: { normal: 4 },
    });
  });

  it('is safe to run twice', () => {
    const once = plan(lent());
    const twice = plan(once.library);
    expect(twice.ownedAdds).toEqual([]);
    expect(twice.precons).toEqual([]);
    expect(twice.library).toEqual(once.library);
  });

  it('leaves precons that are not owned alone', () => {
    const lib: DeckLibrary = { customDecks: [deck('a')], preconOwnership: { [PRECON.key]: 0 } };
    const result = plan(lib);
    expect(result.ownedAdds).toEqual([]);
    expect(result.library).toEqual(lib);
  });

  it('reports cards it cannot place and precons ticked more than once', () => {
    const result = plan({ customDecks: [], preconOwnership: { [PRECON.key]: 2 } }, (_s, base) =>
      base === 50 ? undefined : String(base),
    );
    expect(result.unresolved).toEqual(['Test Precon: SOR:50']);
    expect(result.extraCopies).toEqual([{ key: PRECON.key, copies: 2 }]);
    expect(result.ownedAdds.map((a) => a.base)).toEqual([1, 19, 33]);
  });
});

describe('with the shipped data', () => {
  const read = (path: string) => JSON.parse(readFileSync(`public/${path}`, 'utf8'));

  it('places every card of every precon, and never loses the marker on save', () => {
    const manifest = read('precons/manifest.json').precons as {
      key: string;
      label: string;
      setKey: string;
      aspect: string;
      file: string;
    }[];
    const catalog = manifest.map((m) => ({ ...m, contents: read(`precons/${m.file}`) }));
    const sets = new Map<string, Map<number, { num: string; variant: string }[]>>();
    const first: FirstPrinting = (setKey, base) => {
      if (!sets.has(setKey)) {
        const json = read(`sets/SWU-${setKey}.json`) as {
          cards: { base: number; printings: { num: string; variant: string }[] }[];
        };
        sets.set(setKey, new Map(json.cards.map((c) => [c.base, c.printings])));
      }
      return firstNormalPrinting(base, sets.get(setKey)!.get(base) ?? []);
    };
    const all = {
      customDecks: [],
      preconOwnership: Object.fromEntries(manifest.map((m) => [m.key, 1])),
    };
    const result = planPreconBackfill(all, catalog, first, NOW);
    expect(result.unresolved).toEqual([]);
    expect(result.precons).toHaveLength(manifest.length);
    expect(result.ownedAdds.every((a) => a.count > 0)).toBe(true);
    const reread = parseDeckLibrary(JSON.stringify(result.library));
    expect(reread.customDecks.every((d) => d.inLedger === true)).toBe(true);
    expect(planPreconBackfill(reread, catalog, first, NOW).ownedAdds).toEqual([]);
  });
});

describe('ticking and un-ticking one precon', () => {
  it('a new tick adds the list and builds the deck', () => {
    const tick = planPreconTick(
      { customDecks: [deck('a')], preconOwnership: {} },
      PRECON,
      first,
      NOW,
    );
    expect(tick.ownedAdds.reduce((n, a) => n + a.count, 0)).toBe(7);
    expect(tick.library.preconOwnership[PRECON.key]).toBe(1);
    expect(tick.library.customDecks.map((d) => d.id)).toEqual(['a', PRECON_ID]);
    expect(tick.library.customDecks[1]).toMatchObject({ inLedger: true });
  });

  it('a complete precon can go, taking exactly its own copies out of the inventory', () => {
    const ticked = planPreconTick({ customDecks: [], preconOwnership: {} }, PRECON, first, NOW);
    const out = planPreconUntick(ticked.library, PRECON);
    expect(out).toMatchObject({ ok: true });
    if (!out.ok) return;
    expect(out.removals).toEqual([
      { setKey: 'SOR', base: 1, count: 1 },
      { setKey: 'SOR', base: 19, count: 1 },
      { setKey: 'SOR', base: 33, count: 3 },
      { setKey: 'SOR', base: 50, count: 2 },
    ]);
    expect(out.library.customDecks).toEqual([]);
    expect(out.library.preconOwnership[PRECON.key]).toBe(0);
  });

  it('an incomplete precon cannot go until its cards are back', () => {
    const migrated = plan(lent()).library;
    const out = planPreconUntick(migrated, PRECON);
    expect(out).toEqual({
      ok: false,
      reason: 'Test Precon is incomplete: 2 cards are out in other decks. Put them back first.',
    });
  });

  it('a precon holding other printings cannot go either', () => {
    const ticked = planPreconTick({ customDecks: [], preconOwnership: {} }, PRECON, first, NOW);
    const odd = {
      ...ticked.library,
      customDecks: ticked.library.customDecks.map((d) => ({
        ...d,
        pulledCards: d.pulledCards.map((r) =>
          r.baseNumber === 19 ? { ...r, variants: { hyperspace: 1 } } : r,
        ),
      })),
    };
    expect(planPreconUntick(odd, PRECON)).toMatchObject({ ok: false });
  });

  it('a precon still counted the old way just stops being owned', () => {
    const out = planPreconUntick(ticked(deck('b')), PRECON);
    expect(out).toMatchObject({ ok: true, removals: [] });
  });
});

describe('unledgeredPrecons', () => {
  it('leaves out precons that are already in the inventory', () => {
    const migrated = plan({
      customDecks: [],
      preconOwnership: { [PRECON.key]: 1, old: 1, none: 0 },
    });
    expect(unledgeredPrecons(migrated.library)).toEqual({ old: 1, none: 0 });
  });
});
