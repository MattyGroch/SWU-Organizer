import { describe, expect, it } from 'vitest';

import type { Printing } from './catalog';
import { deckArtNumber } from './deckArt';

const PRINTINGS: Printing[] = [
  { num: '005', variant: 'normal' },
  { num: '525', variant: 'foil' },
  { num: '267', variant: 'hyperspace' },
  { num: '1001', variant: 'showcase' },
];
const LEADER = { setKey: 'JTL', baseNumber: 5, count: 1 } as const;

const built = (variants: Record<string, number>) => ({
  constructed: true,
  pulledCards: [{ ...LEADER, variants }],
});

describe('deckArtNumber', () => {
  it('shows the Normal printing for a deck that is not built', () => {
    expect(deckArtNumber({ constructed: false, pulledCards: [] }, LEADER, PRINTINGS)).toBe('005');
  });

  it("shows the printing a built deck's box holds", () => {
    expect(deckArtNumber(built({ showcase: 1 }), LEADER, PRINTINGS)).toBe('1001');
    expect(deckArtNumber(built({ hyperspace: 1 }), LEADER, PRINTINGS)).toBe('267');
  });

  it('shows the most valuable printing when the box holds several', () => {
    expect(deckArtNumber(built({ normal: 1, showcase: 1 }), LEADER, PRINTINGS)).toBe('1001');
  });

  it("shows a foil's plain counterpart, since a foil has no picture of its own", () => {
    expect(deckArtNumber(built({ foil: 1 }), LEADER, PRINTINGS)).toBe('005');
  });

  it('falls back to Normal when the box recorded no printing for the card', () => {
    expect(deckArtNumber(built({}), LEADER, PRINTINGS)).toBe('005');
    expect(deckArtNumber({ constructed: true, pulledCards: [] }, LEADER, PRINTINGS)).toBe('005');
  });

  it('has no art for a card the catalog does not know', () => {
    expect(deckArtNumber(built({ showcase: 1 }), LEADER, [])).toBeUndefined();
  });
});
