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
import { ToastProvider } from '~/ui/Toasts';

import { PromoCheckPage } from './PromoCheckPage';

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
          { num: 'P25-95F', variant: 'promo-foil', aliases: ['G25-2F'] },
        ],
      },
    ],
  }),
  new Map(),
);

const row = (count: number, extra: object = {}) => ({
  id: 'LOF:P25-95',
  setKey: 'LOF' as const,
  base: 39,
  num: 'P25-95',
  variant: 'promo' as const,
  count,
  updatedAt: 1,
  ...extra,
});

function renderCheck(card?: {
  setKey: 'SEC';
  base: number;
  printings: { num: string; variant: string; aliases?: string[] }[];
}) {
  const set = card
    ? toLoadedSet(
        parseSetCatalog({
          setKey: card.setKey,
          label: card.setKey,
          cards: [
            {
              base: card.base,
              name: 'C-3PO',
              type: 'Unit',
              aspects: [],
              printings: card.printings,
            },
          ],
        }),
        new Map(),
      )
    : lof;
  const key = card?.setKey ?? 'LOF';
  const root = createRootRoute();
  const check = createRoute({
    getParentRoute: () => root,
    path: '/promo-check',
    component: () => (
      <ToastProvider>
        <PromoCheckPage sets={new Map([[key, set]])} />
      </ToastProvider>
    ),
  });
  const intake = createRoute({
    getParentRoute: () => root,
    path: '/intake',
    component: () => null,
  });
  render(
    <RouterProvider
      router={createRouter({
        routeTree: root.addChildren([check, intake]),
        history: createMemoryHistory({ initialEntries: ['/promo-check'] }),
      })}
    />,
  );
}

describe('Promo check', () => {
  beforeEach(async () => {
    await db.open();
    await db.owned.clear();
  });

  it('shows a picture per version, what is recorded now, and where the copies are', async () => {
    await db.owned.put(row(2, { bulk: 1 }));
    renderCheck();
    expect(await screen.findByText(/Card 1 of 1/)).toBeInTheDocument();
    const where = screen.getByRole('list', { name: 'Where your copies are' });
    expect(
      within(where).getByText(/Binder: LOF page 4, row 1, column 3, 1 copy/),
    ).toBeInTheDocument();
    expect(within(where).getByText('Bulk box: 1')).toBeInTheDocument();

    const tiles = within(screen.getByRole('list', { name: 'Versions' })).getAllByRole('listitem');
    expect(tiles).toHaveLength(2);
    expect(tiles[0]!.querySelector('img')).toHaveAttribute('src', '/card-art/P25/95.png');
    expect(tiles[1]!.querySelector('img')).toHaveAttribute('src', '/card-art/G25/2.png');
    expect(within(tiles[0]!).getByText('Recorded now')).toBeInTheDocument();
    expect(within(tiles[1]!).queryByText('Recorded now')).not.toBeInTheDocument();
  });

  it('shows a foil promo with its plain promo’s picture, which is the only one that exists', async () => {
    await db.owned.put(row(1, { id: 'LOF:P25-95F', num: 'P25-95F', variant: 'promo-foil' }));
    renderCheck();
    const tiles = within(await screen.findByRole('list', { name: 'Versions' })).getAllByRole(
      'listitem',
    );
    expect(tiles[0]!.querySelector('img')).toHaveAttribute('src', '/card-art/P25/95.png');
    expect(tiles[1]!.querySelector('img')).toHaveAttribute('src', '/card-art/G25/2.png');
  });

  it('borrows the plain promo’s picture for a foil alias whose own number has none', async () => {
    // SEC C-3PO: the foil is SECOP-27 (has art); its aliases are the foils of the plain promos.
    await db.owned.put({
      id: 'SEC:SECOP-27',
      setKey: 'SEC',
      base: 93,
      num: 'SECOP-27',
      variant: 'promo-foil',
      count: 1,
      updatedAt: 1,
    });
    renderCheck({
      setKey: 'SEC',
      base: 93,
      printings: [
        { num: '093', variant: 'normal' },
        { num: 'SECOP-07', variant: 'promo', aliases: ['C25-5'] },
        { num: 'SECOP-27', variant: 'promo-foil', aliases: ['C25-5F', 'SECOP-07F'] },
      ],
    });
    const tiles = within(await screen.findByRole('list', { name: 'Versions' })).getAllByRole(
      'listitem',
    );
    expect(tiles.map((t) => t.querySelector('img')?.getAttribute('src'))).toEqual([
      '/card-art/SECOP/27.png',
      '/card-art/C25/5.png',
      '/card-art/SECOP/07.png',
    ]);
  });

  it('confirms what is recorded with "Looks right", changing nothing else', async () => {
    await db.owned.put(row(1));
    renderCheck();
    await userEvent.click(await screen.findByRole('button', { name: 'Looks right' }));
    await waitFor(async () =>
      expect(await db.owned.get('LOF:P25-95')).toMatchObject({ count: 1, checked: true }),
    );
    expect(
      await screen.findByText(/Every promo with more than one version is confirmed/),
    ).toBeInTheDocument();
  });

  it('lets a single copy be picked from its picture, and undone', async () => {
    await db.owned.put(row(1, { unhoused: 1 }));
    renderCheck();
    await userEvent.click(await screen.findByRole('radio', { name: /Darth Sidious, Promo G25-2/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () => {
      expect(await db.owned.get('LOF:P25-95')).toBeUndefined();
      expect(await db.owned.get('LOF:G25-2')).toMatchObject({
        count: 1,
        unhoused: 1,
        checked: true,
      });
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(async () => {
      expect(await db.owned.get('LOF:G25-2')).toBeUndefined();
      expect(await db.owned.get('LOF:P25-95')).toMatchObject({ count: 1, unhoused: 1 });
    });
  });

  it('splits several copies across versions, only saving once they add up', async () => {
    await db.owned.put(row(3));
    renderCheck();
    await userEvent.click(await screen.findByRole('button', { name: 'Fewer Promo P25-95' }));
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'More Promo G25-2' }));
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () => {
      expect(await db.owned.get('LOF:P25-95')).toMatchObject({ count: 2 });
      expect(await db.owned.get('LOF:G25-2')).toMatchObject({ count: 1 });
    });
  });

  it('skips a card without changing it, and brings it back on request', async () => {
    await db.owned.put(row(1));
    renderCheck();
    await userEvent.click(await screen.findByRole('button', { name: 'Skip for now' }));
    expect(await screen.findByText(/1 skipped card is still waiting/)).toBeInTheDocument();
    expect((await db.owned.get('LOF:P25-95'))?.checked).toBeUndefined();
    await userEvent.click(screen.getByRole('button', { name: 'Go back to the skipped ones' }));
    expect(await screen.findByText(/Card 1 of 1/)).toBeInTheDocument();
  });

  it('never lists a card with a single promo number', async () => {
    await db.owned.put({ ...row(1), id: 'LOF:039', num: '039', variant: 'normal' });
    renderCheck();
    expect(
      await screen.findByText(/Every promo with more than one version is confirmed/),
    ).toBeInTheDocument();
  });
});
