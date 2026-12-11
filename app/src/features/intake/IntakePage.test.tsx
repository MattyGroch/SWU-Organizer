import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';

import { db } from '~/data/db';
import { rebuildLedger } from '~/data/ledger';
import { writeDeckLibrary } from '~/data/deckLibrary';
import { queueScan } from '~/data/intake';
import { parseSetCatalog, toLoadedSet } from '~/domain/catalog';

import { ToastProvider } from '~/ui/Toasts';

import { IntakePage } from './IntakePage';

const sor = toLoadedSet(
  parseSetCatalog({
    setKey: 'SOR',
    label: 'SOR',
    cards: [
      {
        base: 59,
        name: '2-1B Surgical Droid',
        type: 'Unit',
        aspects: [],
        printings: [
          { num: '059', variant: 'normal' },
          { num: '059F', variant: 'foil' },
          { num: '324', variant: 'hyperspace' },
        ],
      },
    ],
  }),
  new Map(),
);
const sets = new Map([['SOR', sor]]);
const normal = { setKey: 'SOR', base: 59, num: '059', variant: 'normal' } as const;

const linesByNum = async () =>
  Object.fromEntries((await db.intakeLines.toArray()).map((l) => [l.num, l.count]));

describe('Intake on a phone: the Fix sheet', () => {
  beforeEach(async () => {
    // jsdom implements <dialog> but not its modal API.
    HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
      this.open = true;
    };
    HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) {
      this.open = false;
      this.dispatchEvent(new Event('close'));
    };
    await db.open();
    await db.intakeBatches.clear();
    await db.intakeLines.clear();
  });

  it('moves a single scanned copy to whichever printing is tapped', async () => {
    await queueScan(normal);
    render(<IntakePage sets={sets} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Fix 2-1B Surgical Droid' }));

    const sheet = screen.getByRole('dialog');
    const choices = within(sheet).getByRole('radiogroup', { name: /Printing of/ });
    expect(within(choices).getByRole('radio', { name: 'Normal' })).toBeChecked();

    await userEvent.click(within(choices).getByRole('radio', { name: 'Hyperspace' }));
    await waitFor(async () => expect(await linesByNum()).toEqual({ '324': 1 }));
    await waitFor(() =>
      expect(within(sheet).getByRole('radio', { name: 'Hyperspace' })).toBeChecked(),
    );

    await userEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('allocates copies one at a time when there are several, and can remove the card', async () => {
    await queueScan(normal);
    await queueScan(normal);
    render(<IntakePage sets={sets} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Fix 2-1B Surgical Droid' }));

    const sheet = screen.getByRole('dialog');
    await userEvent.click(within(sheet).getByRole('button', { name: /^Foil: 0/ }));
    await waitFor(async () => expect(await linesByNum()).toEqual({ '059': 1, '059F': 1 }));

    await userEvent.click(within(sheet).getByRole('button', { name: 'Remove from batch' }));
    await waitFor(async () => expect(await db.intakeLines.count()).toBe(0));
  });
});

describe('Intake with nothing queued', () => {
  beforeEach(async () => {
    await db.open();
    await db.intakeBatches.clear();
    await db.intakeLines.clear();
  });

  it('offers a way to the scanner', async () => {
    const root = createRootRoute();
    const intake = createRoute({
      getParentRoute: () => root,
      path: '/intake',
      component: () => <IntakePage sets={sets} />,
    });
    const scan = createRoute({
      getParentRoute: () => root,
      path: '/scan',
      component: () => 'Scanner',
    });
    const router = createRouter({
      routeTree: root.addChildren([intake, scan]),
      history: createMemoryHistory({ initialEntries: ['/intake'] }),
    });
    render(<RouterProvider router={router} />);

    await userEvent.click(await screen.findByRole('link', { name: 'Start scanning' }));
    expect(await screen.findByText('Scanner')).toBeInTheDocument();
  });
});

describe('Intake: a scanned deck', () => {
  const deckSet = toLoadedSet(
    parseSetCatalog({
      setKey: 'SOR',
      label: 'SOR',
      cards: [
        {
          base: 10,
          name: 'Darth Vader',
          subtitle: 'Dark Lord of the Sith',
          type: 'Leader',
          aspects: [],
          printings: [{ num: '010', variant: 'normal' }],
        },
        {
          base: 28,
          name: 'Kestro City',
          type: 'Base',
          aspects: [],
          printings: [{ num: '028', variant: 'normal' }],
        },
        {
          base: 59,
          name: '2-1B Surgical Droid',
          type: 'Unit',
          aspects: [],
          printings: [{ num: '059', variant: 'normal' }],
        },
      ],
    }),
    new Map(),
  );
  const deckSets = new Map([['SOR', deckSet]]);
  const vader = { setKey: 'SOR', base: 10, num: '010', variant: 'normal' } as const;
  const kestro = { setKey: 'SOR', base: 28, num: '028', variant: 'normal' } as const;

  /** In a router: once the deck is built, the empty queue links to the scanner. */
  const renderRouted = () => {
    const root = createRootRoute();
    const intake = createRoute({
      getParentRoute: () => root,
      path: '/intake',
      component: () => <IntakePage sets={deckSets} />,
    });
    const router = createRouter({
      routeTree: root.addChildren([intake]),
      history: createMemoryHistory({ initialEntries: ['/intake'] }),
    });
    render(<RouterProvider router={router} />);
  };

  beforeEach(async () => {
    await db.open();
    await Promise.all([
      db.intakeBatches.clear(),
      db.intakeLines.clear(),
      db.owned.clear(),
      db.deckLibrary.clear(),
      db.stacks.clear(),
      db.stackCards.clear(),
    ]);
  });

  it('waits for a base, then builds the named deck', async () => {
    await queueScan(vader, { kind: 'deckScan' });
    await queueScan(normal, { kind: 'deckScan' });
    renderRouted();

    const build = await screen.findByRole('button', { name: 'Build deck with 2 cards' });
    expect(build).toBeDisabled();
    expect(screen.getByText(/No base scanned yet/)).toBeInTheDocument();

    await queueScan(kestro, { kind: 'deckScan' });
    const ready = await screen.findByRole('button', { name: 'Build deck with 3 cards' });
    await waitFor(() => expect(ready).toBeEnabled());
    const name = screen.getByRole('textbox', { name: 'Deck name' });
    expect(name).toHaveValue('Darth Vader – Kestro City');
    await userEvent.clear(name);
    await userEvent.type(name, 'Vader Aggro');
    await userEvent.click(ready);

    await waitFor(async () => expect(await db.intakeBatches.count()).toBe(0));
    const library = JSON.parse((await db.deckLibrary.get('library'))!.json);
    expect(library.customDecks).toMatchObject([{ name: 'Vader Aggro', constructed: true }]);
  });

  it('turns scanned cards into a scanned deck', async () => {
    await queueScan(vader);
    render(<IntakePage sets={deckSets} />);
    await userEvent.click(await screen.findByRole('button', { name: 'It’s a deck' }));
    await userEvent.click(screen.getByRole('button', { name: 'Make it a deck' }));
    expect(await screen.findByText('Scanned deck', { selector: 'h2' })).toBeInTheDocument();
    expect((await db.intakeBatches.toArray()).map((b) => b.kind)).toEqual(['deckScan']);
  });
});

describe('Intake: cards that need a home', () => {
  beforeEach(async () => {
    await db.open();
    await db.owned.clear();
    await db.intakeBatches.clear();
    await db.intakeLines.clear();
  });

  const renderRouted = () => {
    const root = createRootRoute();
    const intake = createRoute({
      getParentRoute: () => root,
      path: '/intake',
      component: () => <IntakePage sets={sets} />,
    });
    render(
      <RouterProvider
        router={createRouter({
          routeTree: root.addChildren([intake]),
          history: createMemoryHistory({ initialEntries: ['/intake'] }),
        })}
      />,
    );
  };

  const builtDeck = {
    id: 'd1',
    name: 'Droid Deck',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    physical: false,
    copies: 1,
    sourceText: '',
    leader: { setKey: 'SOR', baseNumber: 1, count: 1 },
    base: { setKey: 'SOR', baseNumber: 19, count: 1 },
    mainDeck: [{ setKey: 'SOR', baseNumber: 59, count: 1 }],
    sideboard: [],
    constructed: true,
    pulledCards: [{ setKey: 'SOR', baseNumber: 59, count: 1, variants: { foil: 1 } }],
  };

  it('lists a deck copy nobody owns, and clears once it is owned', async () => {
    await writeDeckLibrary({
      customDecks: [builtDeck],
      preconOwnership: {},
    } as unknown as Parameters<typeof writeDeckLibrary>[0]);
    renderRouted();

    const section = await screen.findByRole('region', {
      name: 'Deck copies not in your inventory',
    });
    expect(section.textContent).toMatch(/1×.*2-1B Surgical Droid.*Foil.*Droid Deck/);

    await db.owned.put({
      id: 'SOR:059F',
      setKey: 'SOR',
      base: 59,
      num: '059F',
      variant: 'foil',
      count: 1,
      updatedAt: 0,
    });
    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: 'Deck copies not in your inventory' }),
      ).toBeNull(),
    );
  });

  it('adds an unrecorded deck copy to the inventory on request, and the list clears', async () => {
    await writeDeckLibrary({
      customDecks: [builtDeck],
      preconOwnership: {},
    } as unknown as Parameters<typeof writeDeckLibrary>[0]);
    renderRouted();

    const section = await screen.findByRole('region', {
      name: 'Deck copies not in your inventory',
    });
    // Nothing is added until you say so.
    expect(await db.owned.count()).toBe(0);

    await userEvent.click(within(section).getByRole('button', { name: 'Add to inventory' }));
    await waitFor(async () =>
      expect(await db.owned.get('SOR:059F')).toMatchObject({ count: 1, variant: 'foil' }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: 'Deck copies not in your inventory' }),
      ).toBeNull(),
    );
    // The deck still holds the copy.
    const library = JSON.parse((await db.deckLibrary.get('library'))!.json);
    expect(library.customDecks[0].pulledCards).toHaveLength(1);
  });

  it('cannot add a printing the catalog does not have', async () => {
    await writeDeckLibrary({
      customDecks: [
        {
          ...builtDeck,
          pulledCards: [{ setKey: 'SOR', baseNumber: 59, count: 1, variants: { prestige: 1 } }],
        },
      ],
      preconOwnership: {},
    } as unknown as Parameters<typeof writeDeckLibrary>[0]);
    renderRouted();

    const section = await screen.findByRole('region', {
      name: 'Deck copies not in your inventory',
    });
    expect(within(section).getByRole('button', { name: 'Add to inventory' })).toBeDisabled();
    expect(section.textContent).toMatch(/isn’t in the catalog/);
  });

  it('shows nothing when every deck copy is owned', async () => {
    await db.owned.put({
      id: 'SOR:059F',
      setKey: 'SOR',
      base: 59,
      num: '059F',
      variant: 'foil',
      count: 1,
      updatedAt: 0,
    });
    await writeDeckLibrary({
      customDecks: [builtDeck],
      preconOwnership: {},
    } as unknown as Parameters<typeof writeDeckLibrary>[0]);
    renderRouted();
    await screen.findByText(/Nothing queued/);
    expect(screen.queryByRole('region', { name: 'Deck copies not in your inventory' })).toBeNull();
  });
});

describe('Intake: unhoused copies', () => {
  beforeEach(async () => {
    await db.open();
    await db.owned.clear();
    await db.ledger.clear();
    await db.deckLibrary.clear();
    await db.intakeBatches.clear();
    await db.intakeLines.clear();
  });

  const renderRouted = () => {
    const root = createRootRoute();
    const intake = createRoute({
      getParentRoute: () => root,
      path: '/intake',
      component: () => <IntakePage sets={sets} />,
    });
    render(
      <RouterProvider
        router={createRouter({
          routeTree: root.addChildren([intake]),
          history: createMemoryHistory({ initialEntries: ['/intake'] }),
        })}
      />,
    );
  };

  const seed = async (count: number, unhoused: number, bulk?: number) => {
    await db.owned.put({
      id: 'SOR:059',
      setKey: 'SOR',
      base: 59,
      num: '059',
      variant: 'normal',
      count,
      unhoused,
      ...(bulk && { bulk }),
      updatedAt: 0,
    });
    await rebuildLedger(db);
  };

  it('lists an unhoused copy with the rule’s recommendation, and puts it in the binder', async () => {
    await seed(2, 1);
    renderRouted();

    const section = await screen.findByRole('region', { name: 'Needs a home' });
    expect(section.textContent).toMatch(/1×.*2-1B Surgical Droid.*Normal/);
    expect(await within(section).findByText('Recommended: 1 to the binder')).toBeInTheDocument();

    await userEvent.click(within(section).getByRole('button', { name: 'Put in binder' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Needs a home' })).toBeNull());
    const row = await db.owned.get('SOR:059');
    expect(row?.unhoused).toBeUndefined();
    expect(row?.count).toBe(2);
  });

  it('recommends the bulk box when the pocket is full, and sends it there', async () => {
    await seed(4, 1);
    renderRouted();

    const section = await screen.findByRole('region', { name: 'Needs a home' });
    expect(await within(section).findByText('Recommended: 1 to the bulk box')).toBeInTheDocument();
    expect(within(section).queryByRole('button', { name: 'Bulk box instead' })).toBeNull();

    await userEvent.click(within(section).getByRole('button', { name: 'Put in bulk box' }));
    await waitFor(async () => expect(await db.owned.get('SOR:059')).toMatchObject({ bulk: 1 }));
  });

  it('lets you send a copy to the bulk box instead of the recommended binder', async () => {
    await seed(1, 1);
    renderRouted();

    const section = await screen.findByRole('region', { name: 'Needs a home' });
    await userEvent.click(await within(section).findByRole('button', { name: 'Bulk box instead' }));
    await waitFor(async () => expect(await db.owned.get('SOR:059')).toMatchObject({ bulk: 1 }));
  });

  it('shows nothing when no copy is waiting for a home', async () => {
    await seed(2, 0);
    renderRouted();
    await screen.findByText(/Nothing queued/);
    expect(screen.queryByRole('region', { name: 'Needs a home' })).toBeNull();
  });
});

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
    ],
  }),
  new Map(),
);

describe('Intake: promos with more than one version', () => {
  beforeEach(async () => {
    await db.open();
    await Promise.all([db.owned.clear(), db.intakeBatches.clear(), db.intakeLines.clear()]);
  });

  const renderLof = () => {
    const root = createRootRoute();
    const intake = createRoute({
      getParentRoute: () => root,
      path: '/intake',
      component: () => (
        <ToastProvider>
          <IntakePage sets={new Map([['LOF', lof]])} />
        </ToastProvider>
      ),
    });
    render(
      <RouterProvider
        router={createRouter({
          routeTree: root.addChildren([intake]),
          history: createMemoryHistory({ initialEntries: ['/intake'] }),
        })}
      />,
    );
  };

  it('lets the review say which promo a copy is, and records that exact number', async () => {
    await queueScan({ setKey: 'LOF', base: 39, num: '039', variant: 'normal' });
    renderLof();
    const group = await screen.findByRole('group', { name: 'Printings of Darth Sidious' });
    // Each promo number is its own button, told apart by its number.
    await userEvent.click(within(group).getByRole('button', { name: /^Promo G25-2: 0/ }));
    await waitFor(async () =>
      expect((await db.intakeLines.toArray()).map((l) => [l.num, l.variant, l.count])).toEqual([
        ['G25-2', 'promo', 1],
      ]),
    );

    await userEvent.click(await screen.findByRole('button', { name: 'Add 1 card to collection' }));
    await waitFor(async () =>
      expect(await db.owned.get('LOF:G25-2')).toMatchObject({ variant: 'promo', count: 1 }),
    );
    expect(await db.owned.get('LOF:P25-95')).toBeUndefined();
  });

  it('lists owned promos of such cards, and moves a copy to the version it really is', async () => {
    await db.owned.put({
      id: 'LOF:P25-95',
      setKey: 'LOF',
      base: 39,
      num: 'P25-95',
      variant: 'promo',
      count: 2,
      updatedAt: 1,
    });
    renderLof();
    await userEvent.click(await screen.findByText(/Promos with more than one version/));
    await userEvent.click(await screen.findByRole('button', { name: 'Make one G25-2' }));
    await waitFor(async () => {
      expect(await db.owned.get('LOF:P25-95')).toMatchObject({ count: 1 });
      expect(await db.owned.get('LOF:G25-2')).toMatchObject({ count: 1, variant: 'promo' });
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(async () => {
      expect(await db.owned.get('LOF:P25-95')).toMatchObject({ count: 2 });
      expect(await db.owned.get('LOF:G25-2')).toBeUndefined();
    });
  });

  it('shows nothing for a promo that has only one version', async () => {
    await db.owned.put({
      id: 'LOF:039',
      setKey: 'LOF',
      base: 39,
      num: '039',
      variant: 'normal',
      count: 1,
      updatedAt: 1,
    });
    renderLof();
    await screen.findByText('Intake');
    expect(screen.queryByText(/Promos with more than one version/)).not.toBeInTheDocument();
  });
});

describe('Intake: adding a card by name', () => {
  beforeEach(async () => {
    await db.open();
    await db.owned.clear();
    await db.intakeBatches.clear();
    await db.intakeLines.clear();
  });

  const renderRouted = () => {
    const root = createRootRoute();
    const intake = createRoute({
      getParentRoute: () => root,
      path: '/intake',
      component: () => (
        <ToastProvider>
          <IntakePage sets={sets} />
        </ToastProvider>
      ),
    });
    const putAway = createRoute({
      getParentRoute: () => root,
      path: '/put-away/$stackId',
      component: () => 'Walk-through',
    });
    render(
      <RouterProvider
        router={createRouter({
          routeTree: root.addChildren([intake, putAway]),
          history: createMemoryHistory({ initialEntries: ['/intake'] }),
        })}
      />,
    );
  };

  it('looks a card up and queues it at Normal in an "Added by hand" batch', async () => {
    renderRouted();
    await userEvent.type(await screen.findByRole('combobox', { name: /Search cards/ }), 'surgical');
    await userEvent.click(await screen.findByRole('option', { name: /2-1B Surgical Droid/ }));

    await waitFor(async () => {
      const batches = await db.intakeBatches.toArray();
      expect(batches.map((b) => [b.kind, b.label])).toEqual([['manual', 'Added by hand']]);
    });
    expect((await db.intakeLines.toArray()).map((l) => [l.num, l.variant, l.count])).toEqual([
      ['059', 'normal', 1],
    ]);
    // Nothing counts as owned until the batch is added.
    expect(await db.owned.count()).toBe(0);
    expect(await screen.findByRole('table', { name: 'Added by hand cards' })).toBeInTheDocument();
  });

  it('adds the batch to the collection once reviewed', async () => {
    renderRouted();
    await userEvent.type(await screen.findByRole('combobox', { name: /Search cards/ }), 'surgical');
    await userEvent.click(await screen.findByRole('option', { name: /2-1B Surgical Droid/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Add 1 card to collection' }));
    await waitFor(async () =>
      expect(await db.owned.get('SOR:059')).toMatchObject({ count: 1, unhoused: 1 }),
    );
    await waitFor(async () => expect(await db.intakeBatches.count()).toBe(0));
  });

  it('puts every unhoused card away at once, and undoes the lot', async () => {
    await db.owned.bulkPut([
      {
        id: 'SOR:059',
        setKey: 'SOR',
        base: 59,
        num: '059',
        variant: 'normal',
        count: 1,
        unhoused: 1,
        updatedAt: 1,
      },
      {
        id: 'SOR:033',
        setKey: 'SOR',
        base: 33,
        num: '033',
        variant: 'normal',
        count: 1,
        unhoused: 1,
        updatedAt: 1,
      },
    ]);
    await rebuildLedger();
    renderRouted();
    await userEvent.click(
      await screen.findByRole('button', { name: 'File without the walk-through' }),
    );
    await waitFor(async () => {
      const rows = await db.owned.toArray();
      expect(rows.every((r) => !r.unhoused)).toBe(true);
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(async () => {
      const rows = await db.owned.toArray();
      expect(rows.every((r) => r.unhoused === 1)).toBe(true);
    });
  });

  it('removes a card added by mistake from Needs a home, and undoes it', async () => {
    await db.owned.bulkPut([
      {
        id: 'SOR:059',
        setKey: 'SOR',
        base: 59,
        num: '059',
        variant: 'normal',
        count: 1,
        unhoused: 1,
        updatedAt: 1,
      },
    ]);
    await rebuildLedger();
    renderRouted();
    await userEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    await waitFor(async () => expect(await db.owned.count()).toBe(0));

    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await db.owned.get('SOR:059')).toMatchObject({ unhoused: 1 }));
  });

  it('offers to remove one copy or all of several', async () => {
    await db.owned.bulkPut([
      {
        id: 'SOR:059',
        setKey: 'SOR',
        base: 59,
        num: '059',
        variant: 'normal',
        count: 3,
        unhoused: 3,
        updatedAt: 1,
      },
    ]);
    await rebuildLedger();
    renderRouted();
    await userEvent.click(await screen.findByRole('button', { name: 'Remove one' }));
    await waitFor(async () => expect((await db.owned.get('SOR:059'))?.count).toBe(2));
    await userEvent.click(await screen.findByRole('button', { name: 'Remove all' }));
    await waitFor(async () => expect(await db.owned.count()).toBe(0));
  });

  it('switches a single copy straight from one printing to another, with no step back', async () => {
    renderRouted();
    await userEvent.type(await screen.findByRole('combobox', { name: /Search cards/ }), 'surgical');
    await userEvent.click(await screen.findByRole('option', { name: /2-1B Surgical Droid/ }));

    const group = await screen.findByRole('group', { name: 'Printings of 2-1B Surgical Droid' });
    await userEvent.click(within(group).getByRole('button', { name: /^Hyperspace: 0/ }));
    await waitFor(async () =>
      expect((await db.intakeLines.toArray()).map((l) => [l.variant, l.count])).toContainEqual([
        'hyperspace',
        1,
      ]),
    );

    // Normal now holds nothing; Foil is still one click, not "back to Normal" first.
    await userEvent.click(within(group).getByRole('button', { name: /^Foil: 0/ }));
    await waitFor(async () => {
      const lines = (await db.intakeLines.toArray()).filter((l) => l.count > 0);
      expect(lines.map((l) => [l.variant, l.count])).toEqual([['foil', 1]]);
    });
  });

  it('Put all away starts a walk-through of the unhoused cards, recording nothing yet', async () => {
    await db.owned.bulkPut([
      {
        id: 'SOR:059',
        setKey: 'SOR',
        base: 59,
        num: '059',
        variant: 'normal',
        count: 1,
        unhoused: 1,
        updatedAt: 1,
      },
    ]);
    await rebuildLedger();
    renderRouted();
    await userEvent.click(await screen.findByRole('button', { name: 'Put all away' }));
    expect(await screen.findByText('Walk-through')).toBeInTheDocument();
    const stacks = await db.stacks.toArray();
    expect(stacks).toHaveLength(1);
    expect(stacks[0]).toMatchObject({ fromUnhoused: true });
    expect((await db.stackCards.toArray()).map((c) => c.num)).toEqual(['059']);
    // Still unhoused until the walk-through is finished.
    expect(await db.owned.get('SOR:059')).toMatchObject({ unhoused: 1 });
  });

  it('puts the count between the card and its printings in an Added by hand batch', async () => {
    renderRouted();
    await userEvent.type(await screen.findByRole('combobox', { name: /Search cards/ }), 'surgical');
    await userEvent.click(await screen.findByRole('option', { name: /2-1B Surgical Droid/ }));
    const table = await screen.findByRole('table', { name: 'Added by hand cards' });
    const headers = within(table)
      .getAllByRole('columnheader')
      .map((h) => h.textContent);
    expect(headers.indexOf('Qty')).toBeGreaterThan(headers.indexOf('Card'));
    expect(headers.indexOf('Qty')).toBeLessThan(headers.indexOf('Printings'));
  });
});
