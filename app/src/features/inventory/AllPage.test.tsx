import 'fake-indexeddb/auto';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { beforeEach, describe, expect, it } from 'vitest';

import { db } from '~/data/db';
import { parseSetCatalog, toLoadedSet } from '~/domain/catalog';

import { AllPage } from './AllPage';

const lof = toLoadedSet(
  parseSetCatalog({
    setKey: 'LOF',
    label: 'Legends of the Force',
    cards: [
      {
        base: 39,
        name: 'Darth Sidious',
        subtitle: 'The Phantom Menace',
        type: 'Unit',
        cost: 5,
        rarity: 'Legendary',
        aspects: ['Villainy', 'Command'],
        printings: [
          { num: '039', variant: 'normal' },
          { num: 'P25-95', variant: 'promo', aliases: ['G25-2'] },
        ],
      },
      {
        base: 5,
        name: 'Early Card',
        type: 'Event',
        rarity: 'Common',
        aspects: ['Heroism'],
        printings: [{ num: '005', variant: 'normal' }],
      },
    ],
  }),
  new Map(),
);
const entries = [{ key: 'LOF', label: 'Legends of the Force' }] as never;

const owned = (
  num: string,
  base: number,
  variant: 'normal' | 'promo',
  count: number,
  extra = {},
) => ({
  id: `LOF:${num}`,
  setKey: 'LOF' as const,
  base,
  num,
  variant,
  count,
  updatedAt: 1,
  ...extra,
});

function renderAll() {
  const root = createRootRoute();
  const all = createRoute({
    getParentRoute: () => root,
    path: '/inventory/all',
    component: () => <AllPage entries={entries} sets={new Map([['LOF', lof]])} />,
  });
  const other = createRoute({ getParentRoute: () => root, path: '/$x', component: () => null });
  render(
    <RouterProvider
      router={createRouter({
        routeTree: root.addChildren([all, other]),
        history: createMemoryHistory({ initialEntries: ['/inventory/all'] }),
      })}
    />,
  );
}

describe('Everything page', () => {
  beforeEach(async () => {
    await db.open();
    await Promise.all([db.owned.clear(), db.deckLibrary.clear()]);
  });

  it('lists every owned printing with its copies and where they are', async () => {
    await db.owned.bulkPut([
      owned('039', 39, 'normal', 3, { bulk: 1, unhoused: 1 }),
      owned('P25-95', 39, 'promo', 1),
      owned('005', 5, 'normal', 1),
    ]);
    renderAll();
    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(within(rows[0]!).getByText('Early Card')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Binder LOF p4 r1 c3')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Bulk box')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Needs a home')).toBeInTheDocument();
    expect(within(rows[2]!).getByText('Promo P25-95')).toBeInTheDocument();
    expect(await screen.findByRole('status')).toHaveTextContent('5 copies across 3 printings.');
  });

  it('filters by search and by where the copies are', async () => {
    await db.owned.bulkPut([
      owned('039', 39, 'normal', 2, { bulk: 1 }),
      owned('005', 5, 'normal', 1),
    ]);
    renderAll();
    await screen.findByRole('table');
    await userEvent.type(screen.getByRole('searchbox'), 'early');
    await waitFor(() => expect(screen.queryByText('Darth Sidious')).not.toBeInTheDocument());
    await userEvent.clear(screen.getByRole('searchbox'));
    await userEvent.click(screen.getByRole('button', { name: 'In bulk' }));
    await waitFor(() => expect(screen.queryByText('Early Card')).not.toBeInTheDocument());
    expect(screen.getByText('Darth Sidious')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('match');
  });

  it('shows the card details, sorts by a clicked header, and hides a column', async () => {
    await db.owned.bulkPut([owned('039', 39, 'normal', 3), owned('005', 5, 'normal', 1)]);
    renderAll();
    const table = await screen.findByRole('table');
    const names = () =>
      within(table)
        .getAllByRole('row')
        .slice(1)
        .map((r) => within(r).getAllByRole('rowheader')[0]!.textContent?.slice(0, 5));
    expect(within(table).getByText('Villainy, Command')).toBeInTheDocument();
    expect(within(table).getByText('Legendary')).toBeInTheDocument();
    expect(within(table).getByRole('img', { name: 'Cost 5' })).toBeInTheDocument();
    expect(names()).toEqual(['Early', 'Darth']);

    await userEvent.click(within(table).getByRole('button', { name: /^Copies/ }));
    expect(names()).toEqual(['Early', 'Darth']);
    await userEvent.click(within(table).getByRole('button', { name: /^Copies/ }));
    expect(names()).toEqual(['Darth', 'Early']);
    expect(within(table).getByRole('columnheader', { name: /Copies/ })).toHaveAttribute(
      'aria-sort',
      'descending',
    );
    // A third click goes back to catalog order.
    await userEvent.click(within(table).getByRole('button', { name: /^Copies/ }));
    expect(names()).toEqual(['Early', 'Darth']);

    await userEvent.click(screen.getByText('Columns'));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Rarity' }));
    expect(within(table).queryByText('Legendary')).not.toBeInTheDocument();
    expect(localStorage.getItem('all:columns')).not.toContain('rarity');
  });

  it('narrows by the card, printing and copies filters, and clears them all', async () => {
    await db.owned.bulkPut([owned('039', 39, 'normal', 4), owned('005', 5, 'normal', 1)]);
    renderAll();
    await screen.findByRole('table');
    await userEvent.click(screen.getByRole('button', { name: 'More than 3' }));
    await waitFor(() => expect(screen.queryByText('Early Card')).not.toBeInTheDocument());
    expect(screen.getByText('Darth Sidious')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('match');
    await userEvent.click(screen.getByRole('button', { name: /Clear all/ }));
    expect(await screen.findByText('Early Card')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Event' }));
    await waitFor(() => expect(screen.queryByText('Darth Sidious')).not.toBeInTheDocument());
  });

  it('says so when nothing is owned', async () => {
    renderAll();
    expect(await screen.findByText('Nothing in the collection yet.')).toBeInTheDocument();
  });
});
