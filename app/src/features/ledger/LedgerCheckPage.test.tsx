import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';

import { db } from '~/data/db';
import { writeDeckLibrary } from '~/data/deckLibrary';
import { rebuildLedger } from '~/data/ledger';
import { parseSetCatalog, toLoadedSet } from '~/domain/catalog';
import type { SavedDeck } from '~/domain/decks';

import { LedgerCheckPage } from './LedgerCheckPage';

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
        ],
      },
    ],
  }),
  new Map(),
);
const sets = new Map([['SOR', sor]]);
const own = (num: string, variant: 'normal' | 'foil', count: number) => ({
  id: `SOR:${num}`,
  setKey: 'SOR' as const,
  base: 59,
  num,
  variant,
  count,
  updatedAt: 1,
});
const ref = (baseNumber: number, count = 1) => ({ setKey: 'SOR', baseNumber, count });
const deck = (pulled: SavedDeck['pulledCards']) =>
  ({
    id: 'd1',
    name: 'Test Deck',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    physical: false,
    copies: 1,
    sourceText: '',
    constructed: true,
    pulledCards: pulled,
    leader: ref(1),
    base: ref(2),
    mainDeck: [ref(59, 2)],
    sideboard: [],
  }) as unknown as SavedDeck;

describe('Ledger check', () => {
  beforeEach(async () => {
    await db.open();
    await db.owned.clear();
    await db.deckLibrary.clear();
    await db.ledger.clear();
  });

  it('accounts for every copy and says nothing is wrong on consistent data', async () => {
    await db.owned.bulkPut([own('059', 'normal', 3), own('059F', 'foil', 1)]);
    await writeDeckLibrary({
      customDecks: [deck([{ setKey: 'SOR', baseNumber: 59, count: 2, variants: { normal: 2 } }])],
      preconOwnership: {},
    });
    render(<LedgerCheckPage sets={sets} />);

    expect(await screen.findByText('Every copy is in exactly one place.')).toBeInTheDocument();
    expect(screen.getByText('Copies owned').nextElementSibling).toHaveTextContent('4');
    expect(screen.getByText('In decks').nextElementSibling).toHaveTextContent('2');
    expect(
      screen.getByRole('heading', { name: /not in your inventory \(0\)/ }),
    ).toBeInTheDocument();
  });

  it('lists a deck copy the collection does not own, and writes nothing', async () => {
    await db.owned.put(own('059', 'normal', 1));
    await writeDeckLibrary({
      customDecks: [deck([{ setKey: 'SOR', baseNumber: 59, count: 2, variants: { normal: 2 } }])],
      preconOwnership: {},
    });
    render(<LedgerCheckPage sets={sets} />);

    expect(await screen.findByText(/2-1B Surgical Droid \(SOR\), Normal, in/)).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /not in your inventory \(1\)/ }),
    ).toBeInTheDocument();
    expect(await db.owned.get('SOR:059')).toMatchObject({ count: 1 });
  });

  it('says whether the saved ledger is up to date', async () => {
    await db.owned.put(own('059', 'normal', 2));
    render(<LedgerCheckPage sets={sets} />);
    expect(await screen.findByText(/but 1 rows are behind/)).toBeInTheDocument();

    await rebuildLedger(db);
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(
      await screen.findByText(/Saved on this device \(1 rows\) and up to date/),
    ).toBeInTheDocument();
  });
});
