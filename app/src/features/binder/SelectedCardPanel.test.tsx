import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { parseSetCatalog, toLoadedSet } from '~/domain/catalog';
import { indexOwnership, NO_HOMES, ownedFor } from '~/domain/ownership';

import { SelectedCardPanel } from './SelectedCardPanel';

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
      {
        base: 40,
        name: 'Lone Promo',
        type: 'Unit',
        aspects: [],
        printings: [
          { num: '040', variant: 'normal' },
          { num: 'LOFOP-01', variant: 'promo' },
        ],
      },
    ],
  }),
  new Map(),
);

const panel = (base: number, rows: Parameters<typeof indexOwnership>[0]) => {
  const card = lof.byNumber.get(base)!;
  render(
    <SelectedCardPanel
      set={lof}
      active={{ card, number: base, page: 1, row: 1, column: 1, spreadCol: 0, spreadRow: 0 }}
      counts={ownedFor(indexOwnership(rows), base)}
      held={NO_HOMES}
      decks={[]}
      quota={3}
    />,
  );
};

describe('SelectedCardPanel promo versions', () => {
  it('says which promo versions you hold when the card has several', () => {
    panel(39, [
      { base: 39, num: 'P25-95', variant: 'promo', count: 1 },
      { base: 39, num: 'G25-2', variant: 'promo', count: 2 },
    ]);
    expect(screen.getByText(/Promo versions you own:/)).toHaveTextContent('P25-95 ×1 · G25-2 ×2');
  });

  it('shows the one you hold even if it is not the first number', () => {
    panel(39, [{ base: 39, num: 'G25-2', variant: 'promo', count: 1 }]);
    expect(screen.getByText(/Promo versions you own:/)).toHaveTextContent('G25-2 ×1');
  });

  it('says nothing for a card with one promo, or none held', () => {
    panel(40, [{ base: 40, num: 'LOFOP-01', variant: 'promo', count: 1 }]);
    expect(screen.queryByText(/Promo versions you own:/)).not.toBeInTheDocument();
  });
});
