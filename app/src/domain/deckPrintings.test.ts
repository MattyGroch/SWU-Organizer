import { describe, expect, it } from 'vitest';

import { deckPrintings } from './deckPrintings';
import type { SavedDeck } from './decks';

const deck = (pulledCards: SavedDeck['pulledCards']) => ({ pulledCards }) as SavedDeck;

describe('deckPrintings', () => {
  it('lists printings most valuable first and totals them across the box', () => {
    const result = deckPrintings(
      deck([
        {
          setKey: 'SOR',
          baseNumber: 5,
          count: 3,
          variants: { normal: 1, hyperspace: 2 },
          fromBulk: { normal: 1 },
        },
        { setKey: 'SOR', baseNumber: 9, count: 1, variants: { hyperspace: 1 } },
      ]),
    );
    expect(result.rows[0]!.printings).toEqual([
      { variant: 'hyperspace', count: 2, fromBulk: 0 },
      { variant: 'normal', count: 1, fromBulk: 1 },
    ]);
    expect(result.totals).toEqual([
      { variant: 'hyperspace', count: 3, fromBulk: 0 },
      { variant: 'normal', count: 1, fromBulk: 1 },
    ]);
    expect(result.unrecorded).toBe(0);
  });

  it('counts copies with no recorded printing instead of dropping them', () => {
    const result = deckPrintings(
      deck([
        { setKey: 'SOR', baseNumber: 5, count: 3 },
        { setKey: 'SOR', baseNumber: 6, count: 2, variants: { normal: 1 } },
      ]),
    );
    expect(result.rows.map((r) => r.unrecorded)).toEqual([3, 1]);
    expect(result.unrecorded).toBe(4);
  });
});
