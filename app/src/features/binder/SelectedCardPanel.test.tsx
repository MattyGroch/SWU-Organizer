import { render, screen, within } from '@testing-library/react';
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
  const chips = () =>
    within(screen.getByRole('list', { name: 'Printings of Darth Sidious' })).getAllByRole(
      'listitem',
    );

  it('shows each promo number as its own printing with its own count', () => {
    panel(39, [
      { base: 39, num: 'P25-95', variant: 'promo', count: 1 },
      { base: 39, num: 'G25-2', variant: 'promo', count: 2 },
    ]);
    const promos = chips().filter((li) => /Promo/.test(li.textContent ?? ''));
    expect(promos).toHaveLength(2);
    expect(promos[0]).toHaveTextContent('1');
    expect(promos[1]).toHaveTextContent('2');
    expect(promos[0]!.getAttribute('title')).toContain('P25-95');
    expect(promos[1]!.getAttribute('title')).toContain('G25-2');
  });

  it('counts the one you hold even if it is not the first number', () => {
    panel(39, [{ base: 39, num: 'G25-2', variant: 'promo', count: 1 }]);
    const promos = chips().filter((li) => /Promo/.test(li.textContent ?? ''));
    expect(promos[0]).toHaveTextContent('0');
    expect(promos[1]).toHaveTextContent('1');
  });

  it('keeps the single strip for a card with one promo', () => {
    panel(40, [{ base: 40, num: 'LOFOP-01', variant: 'promo', count: 1 }]);
    expect(
      within(screen.getByRole('list', { name: 'Printings of Lone Promo' })).getAllByRole(
        'listitem',
      ),
    ).toHaveLength(2);
  });
});
