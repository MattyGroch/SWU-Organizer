import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { CardTable } from './CardTable';
import type { CardRow } from './cardRows';

vi.mock('~/ui/useFillViewport', () => ({ useFillViewport: () => {} }));

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    disconnect() {}
  },
);

const rows = Array.from({ length: 200 }, (_, i): CardRow => {
  return {
    base: i + 1,
    name: `Card ${i + 1}`,
    aspects: [],
    quota: 3,
    total: 0,
    inBinder: 0,
    inBulk: 0,
    inDecks: 0,
    pocketInDecks: 0,
    needed: 3,
    status: 'none',
    counts: { total: 0, byVariant: {} },
    value: 0,
    missingCost: 0,
  } as CardRow;
});

describe('CardTable', () => {
  it('scrolls a revealed card into the middle of the list', () => {
    const { container } = render(
      <CardTable
        rows={rows}
        selectedBase={150}
        revealBase={150}
        onSelect={() => {}}
        decks={new Map()}
      />,
    );
    const scroller = container.querySelector('div[class*="scroller"]') as HTMLElement;
    // Row 150 is index 149, 44px each; jsdom has no layout, so the 600px fallback applies.
    expect(scroller.scrollTop).toBe(149 * 44 - (600 - 44) / 2);
  });

  it('leaves the list where it was when nothing is revealed', () => {
    const { container } = render(
      <CardTable rows={rows} selectedBase={150} onSelect={() => {}} decks={new Map()} />,
    );
    expect((container.querySelector('div[class*="scroller"]') as HTMLElement).scrollTop).toBe(0);
  });
});
