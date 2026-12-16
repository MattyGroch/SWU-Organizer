import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

const panel = (
  base: number,
  rows: Parameters<typeof indexOwnership>[0],
  onToggleKeepOut?: (printing: { num: string }, keepOut: boolean) => void,
) => {
  const card = lof.byNumber.get(base)!;
  render(
    <SelectedCardPanel
      set={lof}
      active={{ card, number: base, page: 1, row: 1, column: 1, spreadCol: 0, spreadRow: 0 }}
      counts={ownedFor(indexOwnership(rows), base)}
      held={NO_HOMES}
      decks={[]}
      quota={3}
      onToggleKeepOut={onToggleKeepOut as never}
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

  it('counts the printings you hold when you own none of the promos', () => {
    // Two promo numbers put the strip in per-number mode, but nothing owned is a promo.
    panel(39, [{ base: 39, num: '039', variant: 'normal', count: 2 }]);
    const normal = chips().find((li) => /Normal/.test(li.textContent ?? ''))!;
    expect(normal).toHaveTextContent('2 in binder');
    const promos = chips().filter((li) => /Promo/.test(li.textContent ?? ''));
    expect(promos).toHaveLength(2);
    for (const promo of promos) expect(promo).toHaveTextContent('0 in binder');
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

describe('SelectedCardPanel keep out of decks', () => {
  it('toggles one printing, with no toggle on the Normal of an unowned printing', async () => {
    const calls: Array<[string, boolean]> = [];
    panel(39, [{ base: 39, num: 'P25-95', variant: 'promo', count: 1 }], (p, on) =>
      calls.push([p.num, on]),
    );
    await userEvent.click(screen.getByRole('button', { name: /^Keep out of decks.*P25-95/ }));
    expect(calls).toEqual([['P25-95', true]]);
    // Not owned, so it cannot be kept out.
    expect(screen.getByRole('button', { name: /^Keep out of decks.*G25-2/ })).toBeDisabled();
  });

  it('shows a kept-out printing as pressed, and read-only just labels it', () => {
    panel(
      39,
      [{ base: 39, num: 'P25-95', variant: 'promo', count: 1, keepOut: true }],
      () => undefined,
    );
    expect(screen.getByRole('button', { name: /^Kept out of decks.*P25-95/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('labels a kept-out printing "No decks" when read-only', () => {
    panel(39, [{ base: 39, num: 'P25-95', variant: 'promo', count: 1, keepOut: true }]);
    expect(screen.getByText('No decks')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Keep out of decks/ })).not.toBeInTheDocument();
  });
});
