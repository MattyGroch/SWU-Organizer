import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';

import { db } from '~/data/db';
import { writeDeckLibrary } from '~/data/deckLibrary';

import { AppShell } from './AppShell';

describe('Intake nav badge', () => {
  beforeEach(async () => {
    await db.open();
    await Promise.all([db.owned.clear(), db.deckLibrary.clear(), db.intakeLines.clear()]);
  });

  const deck = {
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

  it('counts a deck copy nobody owns', async () => {
    await writeDeckLibrary({ customDecks: [deck], preconOwnership: {} } as never);
    const root = createRootRoute({ component: () => <AppShell>content</AppShell> });
    const index = createRoute({ getParentRoute: () => root, path: '/', component: () => null });
    render(
      <RouterProvider
        router={createRouter({
          routeTree: root.addChildren([index]),
          history: createMemoryHistory({ initialEntries: ['/'] }),
        })}
      />,
    );
    expect(await screen.findByLabelText(/1 cards need a home/)).toBeInTheDocument();
  });

  it('says which build this is in the footer', async () => {
    const root = createRootRoute({ component: () => <AppShell>content</AppShell> });
    const index = createRoute({ getParentRoute: () => root, path: '/', component: () => null });
    render(
      <RouterProvider
        router={createRouter({
          routeTree: root.addChildren([index]),
          history: createMemoryHistory({ initialEntries: ['/'] }),
        })}
      />,
    );
    // Tests run unstamped, like a dev machine.
    expect(await screen.findByRole('contentinfo')).toHaveTextContent('SWU Organizer dev build');
  });
});
