import { describe, expect, it } from 'vitest';

import {
  adjustInBox,
  applyConstruct,
  applyDeckEdit,
  applyDeconstruct,
  available,
  deckHoldings,
  deckStatus,
  decksHoldingInSet,
  editReturns,
  heldVariants,
  inPlace,
  planConstruct,
  pulledTotals,
  requiredCounts,
  swapAllInBox,
  swapInBox,
  type HomeLookup,
} from './deckBuild';
import type { DeckLibrary, SavedDeck } from './decks';
import { sumVariants, type VariantCounts } from './ownership';

const ref = (
  baseNumber: number,
  count: number,
  variants?: VariantCounts,
  fromBulk?: VariantCounts,
) => ({
  setKey: 'SOR',
  baseNumber,
  count,
  ...(variants && { variants }),
  ...(fromBulk && { fromBulk }),
});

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
    // Leader #1, base #19, 3× #33, sideboard 1× #40.
    leader: ref(1, 1),
    base: ref(19, 1),
    mainDeck: [ref(33, 3)],
    sideboard: [ref(40, 1)],
    ...over,
  };
}

const library = (...decks: SavedDeck[]): DeckLibrary => ({
  customDecks: decks,
  preconOwnership: {},
});

type Spec = number | VariantCounts;
const asVariants = (value: Spec | undefined): VariantCounts =>
  value === undefined ? {} : typeof value === 'number' ? { normal: value } : value;

/**
 * Copies per base number whose home is the binder, and the bulk box. A plain number means
 * that many Normals.
 */
const owning =
  (binder: Record<number, Spec>, bulk: Record<number, Spec> = {}): HomeLookup =>
  (_setKey, base) => ({ binder: asVariants(binder[base]), bulk: asVariants(bulk[base]) });

const FULL = [ref(1, 1), ref(19, 1), ref(33, 3)];
const boxOf = (lib: DeckLibrary, id: string) =>
  lib.customDecks.find((d) => d.id === id)!.pulledCards;

describe('requiredCounts', () => {
  it('leaves the sideboard out unless asked', () => {
    expect([...requiredCounts(deck('a')).keys()]).toEqual(['SOR:1', 'SOR:19', 'SOR:33']);
    expect(requiredCounts(deck('a'), true).get('SOR:40')).toBe(1);
  });
});

describe('binder availability', () => {
  it('is owned minus what built decks hold; unbuilt decks hold nothing', () => {
    const lib = library(
      deck('a', { constructed: true, pulledCards: [ref(33, 2)] }),
      deck('b', { constructed: false, pulledCards: [ref(33, 3)] }),
    );
    expect(pulledTotals(lib).get('SOR:33')).toBe(2);
    expect(available(owning({ 33: 3 }), lib)('SOR', 33)).toEqual({ binder: 1, bulk: 0 });
    expect(available(owning({ 33: 1 }), lib)('SOR', 33)).toEqual({ binder: 0, bulk: 0 });
  });

  it('never offers a Prestige Serialized to a deck', () => {
    const owned = owning({ 33: { normal: 1, 'prestige-serialized': 1 } });
    expect(available(owned, library())('SOR', 33).binder).toBe(1);
  });
});

describe('deckStatus', () => {
  it('is complete when the box holds leader, base and main — sideboard ignored', () => {
    const a = deck('a', { constructed: true, pulledCards: FULL });
    expect(deckStatus(a, library(a), owning({ 1: 1, 19: 1, 33: 3 }))).toEqual({
      state: 'complete',
    });
  });

  it('splits missing cards into ones you own elsewhere and ones you do not', () => {
    // Box is short two #33. One more is owned (in the binder); the other is not.
    const a = deck('a', { constructed: true, pulledCards: [ref(1, 1), ref(19, 1), ref(33, 1)] });
    expect(deckStatus(a, library(a), owning({ 1: 1, 19: 1, 33: 2 }))).toEqual({
      state: 'partial',
      missingOwned: 1,
      missingInBulk: 0,
      missingInPrecon: 0,
      missingUnowned: 1,
    });
  });

  it('counts a copy waiting for a home as owned, not as a card you lack', () => {
    // Box is short one #33, and that copy is owned but unhoused: it can't be taken until it
    // is put away, but it is not a missing purchase.
    const a = deck('a', { constructed: true, pulledCards: [ref(1, 1), ref(19, 1), ref(33, 2)] });
    const homes = owning({ 1: 1, 19: 1, 33: 2 });
    expect(deckStatus(a, library(a), homes, (_set, base) => (base === 33 ? 1 : 0))).toMatchObject({
      missingOwned: 1,
      missingUnowned: 0,
    });
    expect(deckStatus(a, library(a), homes)).toMatchObject({ missingOwned: 0, missingUnowned: 1 });
  });

  it('counts copies held by another built deck as owned', () => {
    const a = deck('a', { constructed: true, pulledCards: [ref(1, 1), ref(19, 1), ref(33, 2)] });
    const b = deck('b', { constructed: true, pulledCards: [ref(33, 1)] });
    expect(deckStatus(a, library(a, b), owning({ 1: 1, 19: 1, 33: 3 }))).toMatchObject({
      missingOwned: 1,
      missingUnowned: 0,
    });
  });
});

describe('planConstruct', () => {
  it('takes from the binder first, then offers other built decks, then the rest is unowned', () => {
    const a = deck('a');
    const b = deck('b', { constructed: true, pulledCards: [ref(33, 1)] });
    // Own 2 Death Troopers: one in the binder, one in deck B. Need 3.
    const lines = planConstruct(a, library(a, b), owning({ 1: 1, 19: 1, 33: 2 }), false);
    expect(lines.find((l) => l.baseNumber === 33)).toEqual({
      setKey: 'SOR',
      baseNumber: 33,
      need: 3,
      fromBinder: 1,
      fromBulk: 0,
      bulkPrintings: {},
      fromDecks: [{ deckId: 'b', deckName: 'B', available: 1 }],
      unowned: 1,
    });
  });

  it('only plans what a partly built deck is still missing', () => {
    const a = deck('a', { constructed: true, pulledCards: [ref(1, 1), ref(19, 1), ref(33, 2)] });
    const lines = planConstruct(a, library(a), owning({ 1: 1, 19: 1, 33: 3 }), false);
    expect(lines).toEqual([
      {
        setKey: 'SOR',
        baseNumber: 33,
        need: 1,
        fromBinder: 1,
        fromBulk: 0,
        bulkPrintings: {},
        fromDecks: [],
        unowned: 0,
      },
    ]);
  });
});

describe('which printings a deck holds', () => {
  const owned = owning({ 33: { normal: 2, prestige: 1 } });

  it('pulls the most valuable printing from the binder, and records it', () => {
    const next = applyConstruct(library(deck('a')), 'a', [ref(33, 1)], [], owned);
    expect(boxOf(next, 'a')).toEqual([ref(33, 1, { prestige: 1 })]);
    expect(inPlace(owned, next)('SOR', 33).binder).toEqual({ normal: 2, prestige: 0 });
  });

  it('puts back exactly what a deck took, whatever order decks are built and broken', () => {
    // A takes the Prestige, then B takes a Normal.
    let lib = applyConstruct(library(deck('a'), deck('b')), 'a', [ref(33, 1)], [], owned);
    lib = applyConstruct(lib, 'b', [ref(33, 1)], [], owned);
    expect(boxOf(lib, 'b')).toEqual([ref(33, 1, { normal: 1 })]);

    // Breaking A must return the Prestige — not reshuffle B's Normal into a Prestige.
    lib = applyDeconstruct(lib, 'a');
    expect(inPlace(owned, lib)('SOR', 33).binder).toEqual({ normal: 1, prestige: 1 });
    expect(heldVariants(lib).get('SOR:33')).toEqual({ normal: 1 });
  });

  it('moves the exact printing when one deck takes from another', () => {
    let lib = applyConstruct(library(deck('a'), deck('b')), 'a', [ref(33, 2)], [], owned);
    expect(boxOf(lib, 'a')).toEqual([ref(33, 2, { prestige: 1, normal: 1 })]);

    lib = applyConstruct(
      lib,
      'b',
      [],
      [{ deckId: 'a', setKey: 'SOR', baseNumber: 33, count: 1 }],
      owned,
    );
    // The most valuable copy moves, and A stays built without it.
    expect(boxOf(lib, 'b')).toEqual([ref(33, 1, { prestige: 1 })]);
    expect(boxOf(lib, 'a')).toEqual([ref(33, 1, { normal: 1 })]);
    expect(lib.customDecks[0]!.constructed).toBe(true);
  });

  it('keeps printings an intake batch already decided', () => {
    const next = applyConstruct(
      library(deck('a')),
      'a',
      [ref(33, 3, { hyperspace: 1, normal: 2 })],
      [],
      owned,
    );
    expect(boxOf(next, 'a')).toEqual([ref(33, 3, { hyperspace: 1, normal: 2 })]);
  });

  it('reads a record without printings as Normal binder copies', () => {
    const a = deck('a', { constructed: true, pulledCards: [ref(33, 1)] });
    expect(heldVariants(library(a)).get('SOR:33')).toEqual({ normal: 1 });
  });

  it('never pulls a Prestige Serialized', () => {
    const withSerialized = owning({ 33: { normal: 1, 'prestige-serialized': 1 } });
    const next = applyConstruct(library(deck('a')), 'a', [ref(33, 1)], [], withSerialized);
    expect(boxOf(next, 'a')).toEqual([ref(33, 1, { normal: 1 })]);
  });
});

describe('applyConstruct', () => {
  it('adds to what a partly built deck already holds', () => {
    const a = deck('a', { constructed: true, pulledCards: [ref(33, 2, { normal: 2 })] });
    const next = applyConstruct(library(a), 'a', [ref(33, 1)], [], owning({ 33: 3 }));
    expect(boxOf(next, 'a')).toEqual([ref(33, 3, { normal: 3 })]);
  });
});

describe('box edits', () => {
  it('deconstruct empties the box', () => {
    const a = deck('a', { constructed: true, pulledCards: FULL });
    expect(applyDeconstruct(library(a), 'a').customDecks[0]).toMatchObject({
      constructed: false,
      pulledCards: [],
    });
  });

  it('− files back the least valuable copy; + takes the most valuable from the binder', () => {
    const owned = owning({ 33: { normal: 2, hyperspace: 1, prestige: 1 } });
    const a = deck('a', {
      constructed: true,
      pulledCards: [ref(33, 3, { prestige: 1, hyperspace: 1, normal: 1 })],
    });
    const down = adjustInBox(library(a), 'a', 'SOR', 33, -1, 3, owned);
    expect(boxOf(down, 'a')).toEqual([ref(33, 2, { prestige: 1, hyperspace: 1 })]);

    const up = adjustInBox(down, 'a', 'SOR', 33, 1, 3, owned);
    expect(boxOf(up, 'a')).toEqual([ref(33, 3, { prestige: 1, hyperspace: 1, normal: 1 })]);
  });

  it('is clamped to what the deck lists, and to what the binder has', () => {
    const owned = owning({ 33: 3 });
    const full = deck('a', { constructed: true, pulledCards: [ref(33, 3, { normal: 3 })] });
    expect(adjustInBox(library(full), 'a', 'SOR', 33, 1, 3, owned)).toEqual(library(full));

    const partial = deck('a', { constructed: true, pulledCards: [ref(33, 1, { normal: 1 })] });
    // Binder has 2 left, but the deck only lists one more slot… and with none left, + does nothing.
    const none = adjustInBox(library(partial), 'a', 'SOR', 33, 1, 3, owning({ 33: 1 }));
    expect(boxOf(none, 'a')).toEqual([ref(33, 1, { normal: 1 })]);

    const gone = adjustInBox(library(partial), 'a', 'SOR', 33, -1, 3, owned);
    expect(boxOf(gone, 'a')).toEqual([]);
  });
});

describe('stored printings', () => {
  it('survive the deck library round trip, and malformed ones are rejected', async () => {
    const { parseDeckLibrary } = await import('./decks');
    const good = deck('a', {
      constructed: true,
      pulledCards: [ref(33, 2, { prestige: 1, normal: 1 })],
    });
    const bad = deck('b', {
      constructed: true,
      pulledCards: [{ setKey: 'SOR', baseNumber: 33, count: 1, variants: { shiny: 1 } as never }],
    });
    const parsed = parseDeckLibrary(JSON.stringify(library(good, bad)));
    expect(parsed.customDecks.map((d) => d.id)).toEqual(['a']);
    expect(parsed.customDecks[0]!.pulledCards).toEqual([ref(33, 2, { prestige: 1, normal: 1 })]);
  });
});

describe('the bulk box', () => {
  // One Normal in the binder; a Normal and a Hyperspace in the bulk box.
  const homes = owning({ 33: 1 }, { 33: { normal: 1, hyperspace: 1 } });

  it('is planned after the binder and before other decks', () => {
    const a = deck('a');
    const b = deck('b', { constructed: true, pulledCards: [ref(33, 1, { normal: 1 })] });
    // Two Normals at home in the binder, one of them out in deck B; one in the bulk box.
    const lines = planConstruct(a, library(a, b), owning({ 33: 2 }, { 33: 1 }), false);
    expect(lines.find((l) => l.baseNumber === 33)).toMatchObject({
      fromBinder: 1,
      fromBulk: 1,
      bulkPrintings: { normal: 1 },
      fromDecks: [{ deckId: 'b', available: 1 }],
      unowned: 0,
    });
  });

  it('records which copies came from it, and leaves the binder copy out of its count', () => {
    const next = applyConstruct(library(deck('a')), 'a', [ref(33, 3)], [], homes);
    expect(boxOf(next, 'a')).toEqual([
      ref(33, 3, { normal: 2, hyperspace: 1 }, { normal: 1, hyperspace: 1 }),
    ]);
    const left = inPlace(homes, next)('SOR', 33);
    expect(sumVariants(left.binder) + sumVariants(left.bulk)).toBe(0);
    // Breaking the deck sends each copy home.
    const back = applyDeconstruct(next, 'a');
    expect(inPlace(homes, back)('SOR', 33)).toEqual(homes('SOR', 33));
  });

  it('counts toward a partial deck as "in bulk"', () => {
    const a = deck('a', { constructed: true, pulledCards: [ref(1, 1), ref(19, 1), ref(33, 1)] });
    expect(deckStatus(a, library(a), owning({ 1: 1, 19: 1, 33: 1 }, { 33: 1 }))).toEqual({
      state: 'partial',
      missingOwned: 0,
      missingInBulk: 1,
      missingInPrecon: 0,
      missingUnowned: 1,
    });
  });

  it('+ falls back to it when the binder is out; − sends a bulk copy back first', () => {
    const a = deck('a', { constructed: true, pulledCards: [ref(33, 1, { normal: 1 })] });
    const up = adjustInBox(library(a), 'a', 'SOR', 33, 1, 3, homes);
    expect(boxOf(up, 'a')).toEqual([ref(33, 2, { normal: 1, hyperspace: 1 }, { hyperspace: 1 })]);
    const down = adjustInBox(up, 'a', 'SOR', 33, -1, 3, homes);
    expect(boxOf(down, 'a')).toEqual([ref(33, 1, { normal: 1 })]);
  });

  it('travels with a copy one deck takes from another', () => {
    const a = deck('a', {
      constructed: true,
      pulledCards: [ref(33, 1, { hyperspace: 1 }, { hyperspace: 1 })],
    });
    const lib = applyConstruct(
      library(a, deck('b')),
      'b',
      [],
      [{ deckId: 'a', setKey: 'SOR', baseNumber: 33, count: 1 }],
      homes,
    );
    expect(boxOf(lib, 'b')).toEqual([ref(33, 1, { hyperspace: 1 }, { hyperspace: 1 })]);
  });
});

describe('editing a deck', () => {
  const contents = (
    mainDeck: ReturnType<typeof ref>[],
    sideboard: ReturnType<typeof ref>[] = [],
  ) => ({
    leader: ref(1, 1),
    base: ref(19, 1),
    mainDeck,
    sideboard,
  });
  const edit = (c: ReturnType<typeof contents>) => ({
    contents: c,
    format: 'premier' as const,
    name: 'A',
    sourceText: 'new',
  });
  // Built with sideboard: 3× #33 (2 Hyperspace, 1 Normal) and #40, a Prestige from bulk.
  const built = deck('a', {
    constructed: true,
    pulledCards: [
      ref(1, 1, { normal: 1 }),
      ref(19, 1, { normal: 1 }),
      ref(33, 3, { hyperspace: 2, normal: 1 }),
      ref(40, 1, { prestige: 1 }, { prestige: 1 }),
    ],
  });

  it('returns nothing for a deck that is not built', () => {
    expect(editReturns(library(deck('a')), 'a', contents([]))).toEqual([]);
  });

  it('moving a card between main deck and sideboard leaves the box alone', () => {
    const moved = contents([ref(33, 2), ref(40, 1)], [ref(33, 1)]);
    expect(editReturns(library(built), 'a', moved)).toEqual([]);
    const next = applyDeckEdit(library(built), 'a', edit(moved));
    expect(boxOf(next, 'a')).toEqual(built.pulledCards);
    expect(next.customDecks[0]).toMatchObject({ format: 'premier', sourceText: 'new' });
  });

  it('a dropped card goes back with its printing and home; the least valuable first', () => {
    const returns = editReturns(library(built), 'a', contents([ref(33, 1)]));
    expect(returns).toEqual([
      ref(33, 2, { normal: 1, hyperspace: 1 }),
      ref(40, 1, { prestige: 1 }, { prestige: 1 }),
    ]);
    const next = applyDeckEdit(library(built), 'a', edit(contents([ref(33, 1)])));
    expect(boxOf(next, 'a')).toEqual([
      ref(1, 1, { normal: 1 }),
      ref(19, 1, { normal: 1 }),
      ref(33, 1, { hyperspace: 1 }),
    ]);
  });

  it('a new card leaves the deck built and missing it', () => {
    const next = applyDeckEdit(library(built), 'a', edit(contents([ref(33, 3), ref(50, 2)])));
    const after = next.customDecks[0]!;
    expect(after.constructed).toBe(true);
    expect(deckStatus(after, next, owning({ 50: 2 }))).toMatchObject({
      state: 'partial',
      missingOwned: 2,
    });
  });

  it('a new leader replaces the old one, and the old one comes home', () => {
    const swapped = { ...contents([ref(33, 3)], [ref(40, 1)]), leader: ref(2, 1) };
    expect(editReturns(library(built), 'a', swapped)).toEqual([ref(1, 1, { normal: 1 })]);
    const twin = applyDeckEdit(
      library(deck('t', { secondLeader: ref(3, 1) })),
      't',
      edit(contents([])),
    );
    expect(twin.customDecks[0]).not.toHaveProperty('secondLeader');
  });
});

describe('decksHoldingInSet', () => {
  it('names each built deck holding a card, most copies first, by home', () => {
    const a = deck('a', { constructed: true, pulledCards: [ref(33, 1)] });
    const b = deck('b', {
      constructed: true,
      pulledCards: [ref(33, 2, { normal: 2 }, { normal: 1 }), ref(40, 1)],
    });
    const unbuilt = deck('c', { pulledCards: [ref(33, 3)] });
    const other = deck('d', {
      constructed: true,
      pulledCards: [{ setKey: 'SHD', baseNumber: 33, count: 1 }],
    });
    const holds = decksHoldingInSet(library(a, b, unbuilt, other), 'SOR');
    expect(holds.get(33)).toEqual([
      { deckId: 'b', name: 'B', binder: 1, bulk: 1 },
      { deckId: 'a', name: 'A', binder: 1, bulk: 0 },
    ]);
    expect(holds.get(40)).toEqual([{ deckId: 'b', name: 'B', binder: 1, bulk: 0 }]);
    expect(holds.has(1)).toBe(false);
  });
});

describe('swapInBox', () => {
  const held = (lib: DeckLibrary, id: string, base: number) =>
    deckHoldings(lib).get(id)!.get(`SOR:${base}`)!;

  it('trades a binder copy in, and the deck copy takes its slot in the pocket', () => {
    const a = deck('a', { constructed: true, pulledCards: [ref(33, 3, { normal: 3 })] });
    const lib = library(a);
    const homes = owning({ 33: { normal: 4, prestige: 1 } });

    const result = swapInBox(lib, 'a', 'SOR', 33, 'normal', 'prestige', homes)!;
    expect(result.toBulk).toBe(false);
    const box = held(result.library, 'a', 33);
    expect(box.binder.prestige).toBe(1);
    expect(box.binder.normal).toBe(2);
    // The pocket still holds two copies: the Prestige left it, the Normal came back.
    const pocket = inPlace(homes, result.library)('SOR', 33).binder;
    expect(pocket.prestige ?? 0).toBe(0);
    expect(pocket.normal).toBe(2);
    // Only the deck's record moved; the one passed in is untouched.
    expect(lib.customDecks[0]!.pulledCards).toEqual([ref(33, 3, { normal: 3 })]);
  });

  it('sends a copy pulled from the bulk box back to bulk, and leaves the pocket short', () => {
    const a = deck('a', {
      constructed: true,
      pulledCards: [ref(33, 1, { normal: 1 }, { normal: 1 })],
    });
    const homes = owning({ 33: { prestige: 1 } }, { 33: { normal: 1 } });

    const result = swapInBox(library(a), 'a', 'SOR', 33, 'normal', 'prestige', homes)!;
    expect(result.toBulk).toBe(true);
    const box = held(result.library, 'a', 33);
    expect(box.binder.prestige).toBe(1);
    expect(box.bulk.normal ?? 0).toBe(0);
    // Bulk never refills the binder: the pocket is now empty.
    const pocket = inPlace(homes, result.library)('SOR', 33);
    expect(pocket.binder.prestige ?? 0).toBe(0);
    expect(pocket.bulk.normal).toBe(1);
  });

  it('takes a binder-homed copy out before one that came from bulk', () => {
    const a = deck('a', {
      constructed: true,
      pulledCards: [ref(33, 2, { normal: 2 }, { normal: 1 })],
    });
    const homes = owning({ 33: { normal: 1, prestige: 1 } }, { 33: { normal: 1 } });
    const result = swapInBox(library(a), 'a', 'SOR', 33, 'normal', 'prestige', homes)!;
    expect(result.toBulk).toBe(false);
    expect(held(result.library, 'a', 33).bulk.normal).toBe(1);
  });

  it('does nothing when the swap no longer holds', () => {
    const a = deck('a', { constructed: true, pulledCards: [ref(33, 1, { normal: 1 })] });
    const lib = library(a);
    const withPrestige = owning({ 33: { normal: 1, prestige: 1 } });
    const swap = (over: Parameters<typeof swapInBox>) => swapInBox(...over);

    // Better copy is not in the pocket (another deck holds it, or it is in bulk).
    expect(
      swapInBox(lib, 'a', 'SOR', 33, 'normal', 'prestige', owning({ 33: { normal: 1 } })),
    ).toBe(null);
    expect(
      swapInBox(
        lib,
        'a',
        'SOR',
        33,
        'normal',
        'prestige',
        owning({ 33: { normal: 1 } }, { 33: { prestige: 1 } }),
      ),
    ).toBe(null);
    // Not better, or the deck does not hold that printing.
    expect(swapInBox(lib, 'a', 'SOR', 33, 'normal', 'normal', withPrestige)).toBe(null);
    expect(swapInBox(lib, 'a', 'SOR', 33, 'hyperspace', 'prestige', withPrestige)).toBe(null);
    // A Prestige Serialized never goes into a deck.
    expect(
      swapInBox(
        lib,
        'a',
        'SOR',
        33,
        'normal',
        'prestige-serialized',
        owning({ 33: { normal: 1, 'prestige-serialized': 1 } }),
      ),
    ).toBe(null);
    // Not built.
    const unbuilt = library(deck('a', { constructed: false, pulledCards: [] }));
    expect(swapInBox(unbuilt, 'a', 'SOR', 33, 'normal', 'prestige', withPrestige)).toBe(null);
    void swap;
  });

  it('cannot be applied twice for one binder copy', () => {
    const a = deck('a', { constructed: true, pulledCards: [ref(33, 3, { normal: 3 })] });
    const homes = owning({ 33: { normal: 4, prestige: 1 } });
    const once = swapInBox(library(a), 'a', 'SOR', 33, 'normal', 'prestige', homes)!;
    expect(swapInBox(once.library, 'a', 'SOR', 33, 'normal', 'prestige', homes)).toBe(null);
  });

  it('leaves the other deck’s flag nothing to claim once one deck has the copy', () => {
    const a = deck('a', { constructed: true, pulledCards: [ref(33, 3, { normal: 3 })] });
    const b = deck('b', { constructed: true, pulledCards: [ref(33, 3, { normal: 3 })] });
    const homes = owning({ 33: { normal: 7, prestige: 1 } });
    const once = swapInBox(library(a, b), 'a', 'SOR', 33, 'normal', 'prestige', homes)!;
    expect(swapInBox(once.library, 'b', 'SOR', 33, 'normal', 'prestige', homes)).toBe(null);
  });
});

describe('swapAllInBox', () => {
  it('swaps every copy of every listed upgrade, in one pass', () => {
    const a = deck('a', {
      constructed: true,
      pulledCards: [ref(33, 3, { normal: 3 }), ref(40, 1, { normal: 1 })],
    });
    const homes = owning({
      33: { normal: 3, hyperspace: 2 },
      40: { normal: 1, prestige: 1 },
    });
    const { library: after, applied } = swapAllInBox(
      library(a),
      'a',
      [
        { setKey: 'SOR', baseNumber: 33, from: 'normal', to: 'hyperspace', count: 2 },
        { setKey: 'SOR', baseNumber: 40, from: 'normal', to: 'prestige', count: 1 },
      ],
      homes,
    );
    expect(applied.map((x) => [x.baseNumber, x.to, x.toBulk])).toEqual([
      [33, 'hyperspace', false],
      [33, 'hyperspace', false],
      [40, 'prestige', false],
    ]);
    const box = deckHoldings(after).get('a')!;
    expect(box.get('SOR:33')!.binder).toEqual({ normal: 1, hyperspace: 2 });
    expect(box.get('SOR:40')!.binder).toEqual({ prestige: 1 });
  });

  it('skips a swap that no longer holds and still does the rest', () => {
    const a = deck('a', {
      constructed: true,
      pulledCards: [ref(33, 1, { normal: 1 }), ref(40, 1, { normal: 1 })],
    });
    // The pocket for #33 has no Hyperspace any more; #40's is fine.
    const homes = owning({ 33: { normal: 1 }, 40: { normal: 1, prestige: 1 } });
    const { applied } = swapAllInBox(
      library(a),
      'a',
      [
        { setKey: 'SOR', baseNumber: 33, from: 'normal', to: 'hyperspace', count: 1 },
        { setKey: 'SOR', baseNumber: 40, from: 'normal', to: 'prestige', count: 1 },
      ],
      homes,
    );
    expect(applied.map((x) => x.baseNumber)).toEqual([40]);
  });

  it('leaves the library as it was when nothing holds', () => {
    const a = deck('a', { constructed: true, pulledCards: [ref(33, 1, { normal: 1 })] });
    const lib = library(a);
    const result = swapAllInBox(
      lib,
      'a',
      [{ setKey: 'SOR', baseNumber: 33, from: 'normal', to: 'hyperspace', count: 1 }],
      owning({ 33: { normal: 1 } }),
    );
    expect(result.applied).toEqual([]);
    expect(result.library).toBe(lib);
  });
});

describe('planConstruct, deck-first', () => {
  const a = deck('a');
  const b = deck('b', { constructed: true, pulledCards: [ref(33, 3)] });
  // Six #33 owned: three are in deck B, three at home in the binder.
  const homes = owning({ 1: 1, 19: 1, 33: 6 });
  const line33 = (declined: string[] = []) =>
    planConstruct(a, library(a, b), homes, false, { declined: new Set(declined) }).find(
      (l) => l.baseNumber === 33,
    )!;

  it('offers other built decks and leaves the binder alone', () => {
    expect(line33()).toMatchObject({
      fromBinder: 0,
      fromDecks: [{ deckId: 'b', available: 3 }],
      unowned: 0,
    });
  });

  it('falls back to the binder for an offer that is declined, still listing it', () => {
    expect(line33(['b|SOR:33'])).toMatchObject({
      fromBinder: 3,
      fromDecks: [{ deckId: 'b', available: 3 }],
    });
  });

  it('takes from the donor you list first, not the oldest deck', () => {
    const c = deck('c', { constructed: true, pulledCards: [ref(33, 3)] });
    const lib = library(a, b, c);
    const from = (order?: string[]) =>
      planConstruct(a, lib, homes, false, { declined: new Set() }, { order }).find(
        (l) => l.baseNumber === 33,
      )!.fromDecks;
    expect(from()).toMatchObject([{ deckId: 'b' }]);
    expect(from(['c', 'b'])).toMatchObject([{ deckId: 'c', available: 3 }]);
    // Ids that match no deck are ignored; unlisted decks keep library order.
    expect(from(['gone'])).toMatchObject([{ deckId: 'b' }]);
  });

  it('never touches a deck marked do-not-touch, with or without deck-first', () => {
    const c = deck('c', { constructed: true, pulledCards: [ref(33, 3)] });
    const lib = library(a, b, c);
    const exclude = new Set(['b']);
    const line = (preferDecks?: { declined: Set<string> }, homesArg = homes) =>
      planConstruct(a, lib, homesArg, false, preferDecks, { exclude }).find(
        (l) => l.baseNumber === 33,
      )!;
    expect(line({ declined: new Set() }).fromDecks).toMatchObject([{ deckId: 'c' }]);
    // Binder empty of #33, so the fallback has to look at decks: still skips b.
    const noBinder = owning({ 1: 1, 19: 1, 33: 0 });
    expect(line(undefined, noBinder).fromDecks.map((d) => d.deckId)).toEqual(['c']);
  });

  it('is unchanged without the option: binder first', () => {
    const line = planConstruct(a, library(a, b), homes, false).find((l) => l.baseNumber === 33)!;
    expect(line).toMatchObject({ fromBinder: 3, fromDecks: [] });
  });
});
