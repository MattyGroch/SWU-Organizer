import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { db, printingId } from '~/data/db';
import { readDeckLibrary } from '~/data/deckLibrary';
import { putAway } from '~/data/unhoused';
import { buildRouter } from '~/router';
import { ToastProvider } from '~/ui/Toasts';

/**
 * The Decks tab over the real stack and the real committed catalog: paste → save → My
 * decks → construct → deconstruct → delete/undo, with every step persisted to IndexedDB.
 */

// These tests resolve decks over every set in the real catalog, so a step can outlast Testing
// Library's 1s default for findBy*/waitFor when CI is loaded (issue #199). Give every async
// query 5s, and the tests themselves room to spend it.
configure({ asyncUtilTimeout: 5000 });
vi.setConfig({ testTimeout: 20_000 });

/**
 * How long a deck's status may take to show after a write. Testing Library's default is one
 * second, which a loaded CI runner has missed ("moves single cards between the box and the
 * binder" failed once there, though it passes on its own).
 */
const UI_SETTLES = 8_000;

const publicDir = join(dirname(fileURLToPath(import.meta.url)), '../../../public');

// SOR #1 Director Krennic (Leader), #19 Security Complex (Base), #33 Death Trooper (Unit).
const DECK = JSON.stringify({
  metadata: { name: 'Krennic Troopers' },
  leader: { id: 'SOR_001', count: 1 },
  base: { id: 'SOR_019', count: 1 },
  deck: [{ id: 'SOR_033', count: 3 }],
  sideboard: [],
});

async function own(base: number, count: number) {
  const num = String(base).padStart(3, '0');
  await db.owned.put({
    id: printingId('SOR', num),
    setKey: 'SOR',
    base,
    num,
    variant: 'normal',
    count,
    updatedAt: 0,
  });
}

async function renderDecks() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const router = buildRouter(queryClient, createMemoryHistory({ initialEntries: ['/decks'] }));
  render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>,
  );
  await screen.findByRole('heading', { name: 'My decks' }, { timeout: 5000 });
}

/** Pastes the deck and saves it. `fireEvent` because typing JSON braces through userEvent is lossy. */
async function pasteAndSave(user: ReturnType<typeof userEvent.setup>) {
  await user.click(within(myDecks()).getByRole('button', { name: 'Import' }));
  const box = screen.getByRole('textbox', { name: 'Decklist' });
  fireEvent.change(box, { target: { value: DECK } });
  // Resolving runs over every set; under a loaded run that can outlast the 1s default.
  await screen.findByRole('table', { name: 'Decklist cards' }, { timeout: 5000 });
  expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('Krennic Troopers');
  await user.click(screen.getByRole('button', { name: 'Save to My decks' }));
  await waitFor(async () => expect((await readDeckLibrary()).customDecks).toHaveLength(1));
}

const myDecks = () => screen.getByRole('region', { name: 'My decks' });

/** The single deck row on the page. */
/**
 * A deck's list item, looked up fresh. A deck whose status changes (built, a card lost) is
 * re-mounted under another group heading, so an element held across that change is detached
 * and anything queried or clicked on it silently misses.
 */
const deckItem = (name = 'Krennic Troopers') => {
  const found = within(myDecks())
    .getAllByRole('listitem')
    .find((li) => within(li).queryByRole('button', { name: new RegExp(name) }));
  if (!found) throw new Error(`No deck list item for ${name}`);
  return found;
};

/**
 * Waits until the deck shows `text`. The status text only appears once the deck has landed
 * under its new group, so this is also the point after which it is safe to click on it.
 */
const expectDeckText = (text: string | RegExp, name?: string) =>
  waitFor(() => expect(within(deckItem(name)).getByText(text)).toBeInTheDocument(), {
    timeout: UI_SETTLES,
  });

/** Waits until the deck sits under the given status section (its heading carries the status). */
const expectDeckGroup = (group: string, name?: string) =>
  waitFor(() => expect(deckItem(name).closest(`[data-group="${group}"]`)).not.toBeNull(), {
    timeout: UI_SETTLES,
  });

/** Opens a deck row's ⋯ menu so its items can be reached. */
async function openMenu(user: ReturnType<typeof userEvent.setup>, scope: HTMLElement) {
  await user.click(within(scope).getByLabelText(/More actions for/));
}

beforeEach(async () => {
  // Most tests want every section open; a device that has never toggled one starts with only
  // Built open (see the test for that below).
  localStorage.setItem('swu.decks.closedGroups', '[]');
  await db.open();
  await db.owned.clear();
  await db.deckLibrary.clear();

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      try {
        return new Response(readFileSync(join(publicDir, url), 'utf8'), { status: 200 });
      } catch {
        return new Response('not found', { status: 404 });
      }
    }),
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  // jsdom implements <dialog> but not its modal API.
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
});

afterEach(async () => {
  vi.unstubAllGlobals();
  localStorage.removeItem('swu.decks.closedGroups');
  await db.owned.clear();
  await db.deckLibrary.clear();
  await db.intakeBatches.clear();
  await db.intakeLines.clear();
});

describe('decks tab, end to end', () => {
  it('starts every section but Built collapsed on a device that has never toggled one', async () => {
    const user = userEvent.setup();
    localStorage.removeItem('swu.decks.closedGroups');
    await own(1, 1);
    await renderDecks();
    await pasteAndSave(user);

    // The saved deck is not built, so it sits in Planned, which starts closed.
    const header = await within(myDecks()).findByRole('button', { name: /^Planned/ });
    expect(header).toHaveAttribute('aria-expanded', 'false');
    expect(
      within(myDecks()).queryByRole('button', { name: /Krennic Troopers/ }),
    ).not.toBeInTheDocument();

    await user.click(header);
    expect(header).toHaveAttribute('aria-expanded', 'true');
    expect(within(myDecks()).getByRole('button', { name: /Krennic Troopers/ })).toBeInTheDocument();
  });

  it('checks a pasted deck against the collection and saves it to My decks', async () => {
    const user = userEvent.setup();
    await own(1, 1);
    await own(19, 1);
    await own(33, 1);
    await renderDecks();

    await pasteAndSave(user);

    const item = within(myDecks()).getByRole('listitem');
    expect(within(item).getByRole('button', { name: /Krennic Troopers/ })).toBeInTheDocument();
    // 3 Death Troopers wanted, 1 owned.
    expect(within(item).getByText('2 unowned')).toBeInTheDocument();
    // The fixture is Spark of Rebellion cards, which have rotated out of Premier, so auto-detect
    // saves it as Eternal, where every card is legal. It is still flagged, with the reason in the
    // tooltip: the list is far short of 50 cards.
    expect(within(item).getByText('Eternal')).toBeInTheDocument();
    expect(
      within(item).getByLabelText(/^Not legal for Eternal: .*at least 50 cards/),
    ).toBeInTheDocument();
    // Saving closes the Import popup.
    expect(screen.queryByRole('dialog', { name: 'Import a decklist' })).not.toBeInTheDocument();
  });

  it('constructs a deck from the binder, then puts it back', async () => {
    const user = userEvent.setup();
    await own(1, 1);
    await own(19, 1);
    await own(33, 3);
    await renderDecks();
    await pasteAndSave(user);

    await user.click(within(myDecks()).getByRole('button', { name: 'Construct' }));
    const dialog = screen.getByRole('dialog', { name: /Construct: Krennic Troopers/ });
    // Binder order: Krennic is page 1, row 1, column 1.
    const firstRow = within(dialog).getAllByRole('row')[1]!;
    expect(firstRow).toHaveTextContent(/^111Director Krennic/);
    await user.click(within(dialog).getByRole('button', { name: 'Mark as built' }));

    await waitFor(async () => {
      const [deck] = (await readDeckLibrary()).customDecks;
      expect(deck?.constructed).toBe(true);
      expect(deck?.pulledCards).toContainEqual({
        setKey: 'SOR',
        baseNumber: 33,
        count: 3,
        variants: { normal: 3 },
      });
    });
    await expectDeckGroup('built');

    await user.click(within(myDecks()).getByRole('button', { name: 'Deconstruct' }));
    const putBack = screen.getByRole('dialog', { name: /Deconstruct: Krennic Troopers/ });
    await user.click(within(putBack).getByRole('button', { name: 'Mark as put away' }));

    await waitFor(async () => {
      const [deck] = (await readDeckLibrary()).customDecks;
      expect(deck?.constructed).toBe(false);
      expect(deck?.pulledCards).toEqual([]);
    });
  });

  it('edits a deck: moves a card to the sideboard and adds one from the lookup', async () => {
    const user = userEvent.setup();
    await own(1, 1);
    await own(19, 1);
    await own(33, 3);
    await renderDecks();
    await pasteAndSave(user);

    await openMenu(user, myDecks());
    await user.click(within(myDecks()).getByRole('link', { name: 'Edit' }));
    const main = await screen.findByRole('region', { name: 'Main deck' }, { timeout: 5000 });
    await user.click(within(main).getByRole('button', { name: /Move one Death Trooper to/ }));
    const side = screen.getByRole('region', { name: 'Sideboard' });
    expect(within(side).getByText('Death Trooper')).toBeInTheDocument();

    // Not owned, so only "All cards" finds it. SOR has rotated, so the deck goes Eternal.
    await user.selectOptions(screen.getByRole('combobox', { name: 'Format' }), 'eternal');
    await user.click(screen.getByRole('button', { name: 'All cards' }));
    await user.click(screen.getByRole('button', { name: 'In aspect' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search cards' }), 'Vanquish');
    const results = screen.getByRole('list', { name: 'Search results' });
    await user.click(within(results).getAllByRole('button', { name: /to the main deck/ })[0]!);
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await screen.findByRole('heading', { name: 'My decks' });
    const [deck] = (await readDeckLibrary()).customDecks;
    expect(deck).toMatchObject({ format: 'eternal', sideboard: [{ baseNumber: 33, count: 1 }] });
    expect(deck?.mainDeck).toHaveLength(2);
    expect(deck?.mainDeck[0]).toMatchObject({ baseNumber: 33, count: 2 });
    // The list fills from the saved library a moment after the heading shows.
    expect(
      await within(myDecks()).findByText('Eternal', {}, { timeout: UI_SETTLES }),
    ).toBeInTheDocument();
  });

  it('builds a new deck: format, leader, base, then cards', async () => {
    const user = userEvent.setup();
    await own(1, 1);
    await own(19, 1);
    await renderDecks();

    // No library saved yet still counts as loaded: the empty state shows.
    expect(await within(myDecks()).findByText(/No saved decks yet/)).toBeInTheDocument();
    await user.click(within(myDecks()).getByRole('link', { name: 'New deck' }));
    // SOR has rotated out of Premier, so this deck is Eternal.
    await user.click(await screen.findByRole('button', { name: /^Eternal/ }, { timeout: 5000 }));

    // Owned cards by default: Krennic is the only leader owned.
    const leaders = screen.getByRole('list', { name: 'Search results' });
    expect(within(leaders).getByText('Director Krennic')).toBeInTheDocument();
    await user.click(within(leaders).getByRole('button', { name: 'Choose' }));
    const bases = screen.getByRole('list', { name: 'Search results' });
    await user.click(within(bases).getByRole('button', { name: 'Choose' }));

    // The editor, unsaved until Save.
    expect(await screen.findByText('New deck — not saved yet')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Deck name' })).toHaveValue('Director Krennic');
    expect((await readDeckLibrary()).customDecks).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'All cards' }));
    await user.click(screen.getByRole('button', { name: 'In aspect' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search cards' }), 'Death Trooper');
    const results = screen.getByRole('list', { name: 'Search results' });
    await user.click(within(results).getAllByRole('button', { name: /to the main deck/ })[0]!);
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await screen.findByRole('heading', { name: 'My decks' });
    const [deck] = (await readDeckLibrary()).customDecks;
    expect(deck).toMatchObject({
      name: 'Director Krennic',
      format: 'eternal',
      constructed: false,
      leader: { setKey: 'SOR', baseNumber: 1, count: 1 },
      base: { setKey: 'SOR', baseNumber: 19, count: 1 },
      mainDeck: [{ count: 1 }],
      sideboard: [],
    });
  }, 30_000);

  it('editing a built deck lists the dropped copies to put back', async () => {
    const user = userEvent.setup();
    await own(1, 1);
    await own(19, 1);
    await own(33, 3);
    await renderDecks();
    await pasteAndSave(user);
    await user.click(within(myDecks()).getByRole('button', { name: 'Construct' }));
    const build = screen.getByRole('dialog', { name: /Construct: Krennic Troopers/ });
    await user.click(within(build).getByRole('button', { name: 'Mark as built' }));
    await expectDeckGroup('built');

    await openMenu(user, myDecks());
    await user.click(within(myDecks()).getByRole('link', { name: 'Edit' }));
    const main = await screen.findByRole('region', { name: 'Main deck' }, { timeout: 5000 });
    await user.click(within(main).getByRole('button', { name: 'One fewer Death Trooper' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    const putBack = screen.getByRole('dialog', { name: /Put back: Krennic Troopers/ });
    expect(within(putBack).getByText('Death Trooper')).toBeInTheDocument();
    await user.click(within(putBack).getByRole('button', { name: 'Save and mark as put back' }));

    await waitFor(async () => {
      const [deck] = (await readDeckLibrary()).customDecks;
      expect(deck?.mainDeck).toEqual([{ setKey: 'SOR', baseNumber: 33, count: 2 }]);
      expect(deck?.constructed).toBe(true);
      expect(deck?.pulledCards).toContainEqual({
        setKey: 'SOR',
        baseNumber: 33,
        count: 2,
        variants: { normal: 2 },
      });
    });
    await expectDeckGroup('built');
  });

  it('builds with cards missing, telling owned-elsewhere from not owned', async () => {
    const user = userEvent.setup();
    // Own all three Death Troopers, but deck A already has two in its box.
    await own(1, 1);
    await own(19, 1);
    await own(33, 3);
    await renderDecks();
    await pasteAndSave(user);
    const [first] = (await readDeckLibrary()).customDecks;
    await db.deckLibrary.put({
      id: 'library',
      updatedAt: 0,
      json: JSON.stringify({
        preconOwnership: {},
        customDecks: [
          first,
          {
            ...first,
            id: 'other',
            name: 'Other deck',
            constructed: true,
            pulledCards: [{ setKey: 'SOR', baseNumber: 33, count: 2 }],
          },
        ],
      }),
    });

    await within(myDecks()).findAllByRole('listitem');
    // Fully owned, but two troopers are in the other deck: not "Ready to build".
    await waitFor(() =>
      expect(deckItem().closest('[data-group]')).toHaveAttribute('data-group', 'blocked'),
    );
    expect(within(deckItem()).getByText('2 unavailable')).toBeInTheDocument();
    await user.click(within(deckItem()).getByRole('button', { name: 'Construct' }));
    const dialog = screen.getByRole('dialog', { name: /Construct: Krennic Troopers/ });

    // Binder supplies leader, base and the one free trooper; deck A holds the other two.
    const offer = within(dialog).getByRole('checkbox', {
      name: /Take 2× Death Trooper .* from Other deck/,
    });
    expect(offer).not.toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: 'Mark as built, cards missing' }));

    // Left them in the other deck: this one is built, missing 2 that are owned elsewhere.
    await expectDeckText('2 missing');
    await user.click(within(deckItem()).getByRole('button', { name: /Krennic Troopers/ }));
    await expectDeckText('2 owned elsewhere');
    expect(within(deckItem()).queryByText(/not owned/)).not.toBeInTheDocument();
  });

  it('shows which printings a built deck holds, and only for a built deck', async () => {
    const user = userEvent.setup();
    await renderDecks();
    await pasteAndSave(user);
    expect(within(deckItem()).queryByRole('button', { name: /Show printings/ })).toBeNull();

    const [first] = (await readDeckLibrary()).customDecks;
    await db.deckLibrary.put({
      id: 'library',
      updatedAt: 0,
      json: JSON.stringify({
        preconOwnership: {},
        customDecks: [
          {
            ...first,
            constructed: true,
            pulledCards: [
              { setKey: 'SOR', baseNumber: 33, count: 3, variants: { hyperspace: 2, normal: 1 } },
            ],
          },
        ],
      }),
    });

    await waitFor(() =>
      expect(within(deckItem()).getByRole('button', { name: /Show printings/ })).toBeTruthy(),
    );
    await user.click(within(deckItem()).getByRole('button', { name: /Show printings/ }));
    const dialog = screen.getByRole('dialog', { name: /Printings in/ });
    expect(within(dialog).getAllByText(/2× Hyperspace/).length).toBeGreaterThan(0);
    expect(within(dialog).getAllByText(/1× Normal/).length).toBeGreaterThan(0);
  });

  it('flags a built deck holding copies that are not in the inventory', async () => {
    const user = userEvent.setup();
    await own(1, 1);
    await own(19, 1);
    await renderDecks();
    await pasteAndSave(user);
    const [first] = (await readDeckLibrary()).customDecks;
    const build = (pulledCards: unknown[]) =>
      db.deckLibrary.put({
        id: 'library',
        updatedAt: 0,
        json: JSON.stringify({
          preconOwnership: {},
          customDecks: [{ ...first, constructed: true, pulledCards }],
        }),
      });

    // Three Death Troopers recorded as Normal placeholders, none in the inventory.
    await build([{ setKey: 'SOR', baseNumber: 33, count: 3, variants: { normal: 3 } }]);
    await waitFor(() => expect(deckItem()).toHaveAttribute('data-status', 'partial'), {
      timeout: UI_SETTLES,
    });
    const flag = await within(deckItem()).findByText(
      /3 not in inventory/,
      {},
      { timeout: UI_SETTLES },
    );
    expect(flag.closest('a')).toHaveAttribute('href', '/intake');

    // Once they are owned, the flag goes.
    await own(33, 3);
    await waitFor(() => expect(within(deckItem()).queryByText(/not in inventory/)).toBeNull(), {
      timeout: UI_SETTLES,
    });
  });

  it('takes a card from another built deck, leaving that one flagged', async () => {
    const user = userEvent.setup();
    await own(1, 1);
    await own(19, 1);
    await own(33, 3);
    await renderDecks();
    await pasteAndSave(user);
    const [first] = (await readDeckLibrary()).customDecks;
    await db.deckLibrary.put({
      id: 'library',
      updatedAt: 0,
      json: JSON.stringify({
        preconOwnership: {},
        customDecks: [
          first,
          {
            ...first,
            id: 'other',
            name: 'Other deck',
            constructed: true,
            pulledCards: [
              { setKey: 'SOR', baseNumber: 1, count: 1 },
              { setKey: 'SOR', baseNumber: 19, count: 1 },
              { setKey: 'SOR', baseNumber: 33, count: 2 },
            ],
          },
        ],
      }),
    });

    await waitFor(() => expect(within(myDecks()).getAllByRole('listitem')).toHaveLength(2));
    await user.click(within(deckItem()).getByRole('button', { name: 'Construct' }));
    const dialog = screen.getByRole('dialog', { name: /Construct/ });
    for (const box of within(dialog).getAllByRole('checkbox', { name: /^Take/ })) {
      await user.click(box);
    }
    await user.click(within(dialog).getByRole('button', { name: 'Mark as built' }));

    await waitFor(async () => {
      const [mine, other] = (await readDeckLibrary()).customDecks;
      expect(mine).toMatchObject({ constructed: true });
      expect(other).toMatchObject({ constructed: true, pulledCards: [] });
    });
    // The deck that lost its cards is under Needs attention; the one it took from stays built.
    await expectDeckText(/^\d+ missing$/, 'Other deck');
    await expectDeckGroup('built', 'Krennic Troopers');
  });

  it('moves single cards between the box and the binder', async () => {
    const user = userEvent.setup();
    await own(1, 1);
    await own(19, 1);
    await own(33, 3);
    await renderDecks();
    await pasteAndSave(user);
    await user.click(within(myDecks()).getByRole('button', { name: 'Construct' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Mark as built' }),
    );
    await expectDeckGroup('built');

    await user.click(within(myDecks()).getByRole('button', { name: /Krennic Troopers/ }));
    await user.click(
      within(myDecks()).getByRole('button', { name: /Take one Death Trooper out of the box/ }),
    );
    // The copy is still owned, but it has no home until it is put away from Intake.
    expect(await within(myDecks()).findByText('1 owned elsewhere')).toBeInTheDocument();
    expect(await db.owned.get(printingId('SOR', '033'))).toMatchObject({ count: 3, unhoused: 1 });

    await putAway({ setKey: 'SOR', base: 33, num: '033', variant: 'normal' }, 3);
    await user.click(
      within(myDecks()).getByRole('button', { name: /Put one Death Trooper from the binder/ }),
    );
    await expectDeckGroup('built');
  });

  it('flags cards you do not own at all', async () => {
    const user = userEvent.setup();
    await renderDecks();
    await pasteAndSave(user);

    await user.click(within(myDecks()).getByRole('button', { name: 'Construct' }));
    const dialog = screen.getByRole('dialog', { name: /Construct/ });
    expect(
      within(dialog).getByRole('heading', { name: 'Not owned — purchase list' }),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Mark as built, cards missing' }));
    await expectDeckText(/^\d+ missing$/);
    await user.click(within(deckItem()).getByRole('button', { name: /Krennic Troopers/ }));
    expect(await within(myDecks()).findByText('5 not owned')).toBeInTheDocument();
  });

  it('lists owned precons on their own tab, apart from your decks', async () => {
    const user = userEvent.setup();
    await db.deckLibrary.put({
      id: 'library',
      updatedAt: 0,
      json: JSON.stringify({
        customDecks: [],
        preconOwnership: { 'TS26-master-and-apprentice': 1 },
      }),
    });
    await renderDecks();
    await pasteAndSave(user);

    // The Decks tab shows only your own deck; the precon is not in it.
    const own = within(myDecks()).getAllByRole('listitem');
    expect(own).toHaveLength(1);
    expect(own[0]).toHaveTextContent('Krennic Troopers');
    expect(within(myDecks()).queryByText(/Master and Apprentice/)).not.toBeInTheDocument();

    await user.click(within(myDecks()).getByRole('radio', { name: /^Precons/ }));
    const precons = within(myDecks()).getAllByRole('listitem');
    expect(precons[0]).toHaveTextContent(/Master and Apprentice/);
    expect(within(myDecks()).queryByText('Krennic Troopers')).not.toBeInTheDocument();
    // A precon can't be edited, so its menu has no Edit.
    await openMenu(user, precons[0]!);
    expect(within(precons[0]!).queryByRole('link', { name: 'Edit' })).not.toBeInTheDocument();
  });

  it('offers to add an owned precon to the inventory, previews it, and does it once', async () => {
    const user = userEvent.setup();
    const list = JSON.parse(
      readFileSync(join(publicDir, 'precons/TS26-master-and-apprentice.json'), 'utf8'),
    ) as {
      leader: { count: number };
      base: { count: number };
      secondLeader?: { count: number };
      mainDeck: { count: number }[];
      sideboard: { count: number }[];
    };
    const total =
      list.leader.count +
      list.base.count +
      (list.secondLeader?.count ?? 0) +
      [...list.mainDeck, ...list.sideboard].reduce((n, r) => n + r.count, 0);
    await db.deckLibrary.put({
      id: 'library',
      updatedAt: 0,
      json: JSON.stringify({
        customDecks: [],
        preconOwnership: { 'TS26-master-and-apprentice': 1 },
      }),
    });
    await renderDecks();

    const banner = await screen.findByRole('status');
    expect(banner).toHaveTextContent("1 of your precons isn't in your inventory yet.");
    await user.click(within(banner).getByRole('button', { name: /Review and add their cards/ }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Add your precon cards to the inventory',
    });
    expect(within(dialog).getByRole('row', { name: /Master and Apprentice/ })).toHaveTextContent(
      String(total),
    );
    // Nothing is written until it is confirmed.
    expect(await db.owned.count()).toBe(0);

    await user.click(
      within(dialog).getByRole('button', { name: `Add ${total} cards to my inventory` }),
    );
    await waitFor(async () => expect((await db.owned.toArray()).length).toBeGreaterThan(0));
    const added = (await db.owned.toArray()).reduce((n, r) => n + r.count, 0);
    expect(added).toBe(total);
    const library = await readDeckLibrary();
    expect(library.customDecks.map((d) => [d.id, d.inLedger])).toEqual([
      ['precon:TS26-master-and-apprentice', true],
    ]);
    await waitFor(() =>
      expect(screen.queryByText(/in your inventory yet/)).not.toBeInTheDocument(),
    );
  });

  it('manages which precons you own from a dialog on the Precons tab', async () => {
    const user = userEvent.setup();
    await renderDecks();

    // The button belongs to the Precons tab only.
    expect(screen.queryByRole('button', { name: /Manage precons/ })).not.toBeInTheDocument();
    await user.click(within(myDecks()).getByRole('radio', { name: /^Precons/ }));
    expect(within(myDecks()).getByText(/No precons marked as owned yet/)).toBeInTheDocument();

    await user.click(within(myDecks()).getByRole('button', { name: /Manage precons/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Manage precons' });
    expect(within(dialog).getByText(/^0 of \d+ owned$/)).toBeInTheDocument();

    const tile = within(dialog).getAllByRole('button', { pressed: false })[0]!;
    await user.click(tile);
    await waitFor(() => expect(within(dialog).getByText(/^1 of \d+ owned$/)).toBeInTheDocument());

    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(within(myDecks()).getAllByRole('listitem')).toHaveLength(1);
  });

  it('offers Copy missing only where a deck has cards missing', async () => {
    const user = userEvent.setup();
    await own(1, 1);
    await own(19, 1);
    await own(33, 3);
    await renderDecks();
    await pasteAndSave(user);

    await openMenu(user, deckItem());
    expect(within(myDecks()).getByRole('button', { name: 'Copy missing' })).toBeInTheDocument();

    await user.click(within(myDecks()).getByRole('button', { name: 'Construct' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Mark as built' }),
    );
    await expectDeckGroup('built');
    await openMenu(user, deckItem());
    expect(
      within(myDecks()).queryByRole('button', { name: 'Copy missing' }),
    ).not.toBeInTheDocument();
  });

  it('deletes a deck with undo', async () => {
    const user = userEvent.setup();
    await renderDecks();
    await pasteAndSave(user);

    await user.click(within(myDecks()).getByRole('button', { name: /Krennic Troopers/ }));
    await user.click(within(myDecks()).getByRole('button', { name: 'Delete' }));
    await waitFor(async () => expect((await readDeckLibrary()).customDecks).toHaveLength(0));

    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await readDeckLibrary()).customDecks).toHaveLength(1));
  });

  it('exports a deck as the JSON Karabast and swudb.com import', async () => {
    const user = userEvent.setup();
    await renderDecks();
    await pasteAndSave(user);

    await openMenu(user, myDecks());
    await user.click(within(myDecks()).getByRole('button', { name: 'Export' }));
    await screen.findByText(/“Krennic Troopers” copied/);
    expect(await navigator.clipboard.readText()).toBe(DECK);
  });

  it('adds a deck bought already built through intake, with a variant corrected', async () => {
    const user = userEvent.setup();
    await renderDecks();
    await pasteAndSave(user);

    await openMenu(user, myDecks());
    await user.click(within(myDecks()).getByRole('button', { name: 'Add to collection' }));
    const batch = await screen.findByRole(
      'region',
      { name: 'Krennic Troopers' },
      { timeout: 5000 },
    );
    // Nothing is owned while it waits for review.
    expect(await db.owned.count()).toBe(0);

    // One of the three troopers is a Hyperspace: click H once.
    const printings = within(batch).getByRole('group', { name: 'Printings of Death Trooper' });
    await user.click(within(printings).getByRole('button', { name: /^Hyperspace: 0\./ }));
    expect(
      await within(printings).findByRole('button', { name: /^Hyperspace: 1\./ }),
    ).toBeInTheDocument();
    expect(
      within(printings).getByRole('button', { name: 'Normal: 2. Move one back' }),
    ).toBeInTheDocument();

    // N takes it back, and ↺ undoes everything; then set the Hyperspace again.
    await user.click(within(printings).getByRole('button', { name: /^Normal: 2/ }));
    expect(
      await within(printings).findByRole('button', { name: /^Normal: 3/ }),
    ).toBeInTheDocument();
    await user.click(within(printings).getByRole('button', { name: /^Hyperspace: 0\./ }));
    await user.click(await within(printings).findByRole('button', { name: /^Hyperspace: 1\./ }));
    expect(
      await within(printings).findByRole('button', { name: /^Hyperspace: 2\./ }),
    ).toBeInTheDocument();
    await user.click(
      within(batch).getByRole('button', { name: 'Move every Death Trooper back to Normal' }),
    );
    expect(
      await within(printings).findByRole('button', { name: /^Normal: 3/ }),
    ).toBeInTheDocument();
    await user.click(within(printings).getByRole('button', { name: /^Hyperspace: 0\./ }));
    expect(
      await within(printings).findByRole('button', { name: /^Hyperspace: 1\./ }),
    ).toBeInTheDocument();
    await user.click(within(batch).getByRole('button', { name: /Add 5 cards & mark deck built/ }));

    await waitFor(async () => expect(await db.intakeLines.count()).toBe(0));
    const troopers = await db.owned.where('[setKey+base]').equals(['SOR', 33]).toArray();
    expect(troopers.map((r) => [r.variant, r.count]).sort()).toEqual([
      ['hyperspace', 1],
      ['normal', 2],
    ]);
    const [deck] = (await readDeckLibrary()).customDecks;
    expect(deck).toMatchObject({ constructed: true });
    // The deck remembers the Hyperspace, so deconstructing puts that printing back.
    expect(deck!.pulledCards).toContainEqual({
      setKey: 'SOR',
      baseNumber: 33,
      count: 3,
      variants: { normal: 2, hyperspace: 1 },
    });
  });

  it('adds the cards a part-built deck is missing, straight into its box', async () => {
    const user = userEvent.setup();
    await own(1, 1);
    await own(19, 1);
    await own(33, 1);
    await renderDecks();
    await pasteAndSave(user);

    await user.click(within(myDecks()).getByRole('button', { name: 'Construct' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Mark as built, cards missing',
      }),
    );
    await expectDeckText(/^\d+ missing$/);
    await user.click(within(deckItem()).getByRole('button', { name: /Krennic Troopers/ }));
    expect(await within(myDecks()).findByText('2 not owned')).toBeInTheDocument();

    await openMenu(user, myDecks());
    await user.click(within(myDecks()).getByRole('button', { name: 'Add missing' }));
    const batch = await screen.findByRole(
      'region',
      { name: 'Krennic Troopers · missing cards' },
      { timeout: 5000 },
    );
    // Only the two troopers not owned are queued.
    const lines = await db.intakeLines.toArray();
    expect(lines.map((l) => [l.base, l.count])).toEqual([[33, 2]]);
    await user.click(within(batch).getByRole('button', { name: 'Add 2 cards to deck’s box' }));

    await waitFor(async () => expect(await db.intakeLines.count()).toBe(0));
    const [trooper] = await db.owned.where('[setKey+base]').equals(['SOR', 33]).toArray();
    expect(trooper).toMatchObject({ variant: 'normal', count: 3 });
    const [deck] = (await readDeckLibrary()).customDecks;
    expect(deck).toMatchObject({ constructed: true });
    // The box keeps the trooper pulled from the binder and gains the two bought.
    expect(deck!.pulledCards).toContainEqual({
      setKey: 'SOR',
      baseNumber: 33,
      count: 3,
      variants: { normal: 3 },
    });
  });
});

describe('deck upgrades from the binder', () => {
  /** A Death Trooper (#33) printing other than the Normal; `num` is its own collector number. */
  async function ownTrooper(variant: 'hyperspace' | 'foil', num: string, count = 1) {
    await db.owned.put({
      id: printingId('SOR', num),
      setKey: 'SOR',
      base: 33,
      num,
      variant,
      count,
      updatedAt: 0,
    });
  }

  async function buildDeck(user: ReturnType<typeof userEvent.setup>) {
    await own(1, 1);
    await own(19, 1);
    await own(33, 3);
    await renderDecks();
    await pasteAndSave(user);
    await user.click(within(myDecks()).getByRole('button', { name: 'Construct' }));
    const dialog = screen.getByRole('dialog', { name: /Construct: Krennic Troopers/ });
    await user.click(within(dialog).getByRole('button', { name: 'Mark as built' }));
    await expectDeckGroup('built');
  }

  it('flags a better printing scanned into the binder, and lists it without changing the deck', async () => {
    const user = userEvent.setup();
    await buildDeck(user);
    expect(within(myDecks()).queryByText(/bling potential/i)).not.toBeInTheDocument();

    // The three Normals are in the deck; a Hyperspace lands in the binder.
    await ownTrooper('hyperspace', '299');
    const badge = await within(myDecks()).findByRole('button', { name: /bling potential · 1/i });

    await user.click(badge);
    const list = within(myDecks()).getByRole('region', { name: 'Bling potential in your binder' });
    expect(list).toHaveTextContent(/Death Trooper: Normal → Hyperspace/);

    // Read-only: the deck's box and the collection are exactly as they were.
    const [deck] = (await readDeckLibrary()).customDecks;
    expect(deck!.pulledCards).toContainEqual({
      setKey: 'SOR',
      baseNumber: 33,
      count: 3,
      variants: { normal: 3 },
    });
    const rows = await db.owned.where('[setKey+base]').equals(['SOR', 33]).toArray();
    expect(rows.map((r) => [r.variant, r.count]).sort()).toEqual([
      ['hyperspace', 1],
      ['normal', 3],
    ]);
  });

  it('shows nothing for a deck that is not built, or when nothing in the binder is better', async () => {
    const user = userEvent.setup();
    await own(1, 1);
    await own(19, 1);
    await own(33, 3);
    await ownTrooper('hyperspace', '299');
    await renderDecks();
    await pasteAndSave(user);

    // Saved but not built: its copies are still in the binder, nothing to swap.
    expect(deckItem().closest('[data-group="ready"]')).not.toBeNull();
    expect(within(myDecks()).queryByText(/bling potential/i)).not.toBeInTheDocument();
  });

  it('swaps the better copy into the deck after a confirm, touching only the deck', async () => {
    const user = userEvent.setup();
    await buildDeck(user);
    await ownTrooper('hyperspace', '299');
    await user.click(
      await within(myDecks()).findByRole('button', { name: /bling potential · 1/i }),
    );

    await user.click(
      within(myDecks()).getByRole('button', {
        name: 'Swap Hyperspace Death Trooper into Krennic Troopers',
      }),
    );
    // Nothing changes until it is confirmed, and the steps say what to do with the cards.
    const confirm = within(myDecks()).getByRole('group', {
      name: /Confirm swap for Death Trooper/,
    });
    expect(confirm).toHaveTextContent(/SOR page 3, row 3, column 1/);
    expect(confirm).toHaveTextContent(/Put the Normal in that binder pocket/);
    expect((await readDeckLibrary()).customDecks[0]!.pulledCards).toContainEqual({
      setKey: 'SOR',
      baseNumber: 33,
      count: 3,
      variants: { normal: 3 },
    });

    await user.click(within(confirm).getByRole('button', { name: 'Swap now' }));

    await waitFor(async () => {
      const [deck] = (await readDeckLibrary()).customDecks;
      expect(deck!.pulledCards).toContainEqual({
        setKey: 'SOR',
        baseNumber: 33,
        count: 3,
        variants: { normal: 2, hyperspace: 1 },
      });
    });
    // The collection itself is untouched: same rows, same counts, nothing moved to bulk.
    const rows = await db.owned.where('[setKey+base]').equals(['SOR', 33]).toArray();
    expect(rows.map((r) => [r.variant, r.count, r.bulk ?? 0]).sort()).toEqual([
      ['hyperspace', 1, 0],
      ['normal', 3, 0],
    ]);
    // The flag clears, and the toast says where the old copy goes.
    await waitFor(() =>
      expect(within(myDecks()).queryByText(/bling potential/i)).not.toBeInTheDocument(),
    );
    expect(await screen.findByText(/Put the Normal in the binder pocket/)).toBeInTheDocument();
  });

  it('swaps every bling copy at once from a pick list, writing only the deck', async () => {
    const user = userEvent.setup();
    await buildDeck(user);
    await ownTrooper('hyperspace', '299', 2);
    await user.click(
      await within(myDecks()).findByRole('button', { name: /bling potential · 2/i }),
    );

    await user.click(
      within(myDecks()).getByRole('button', { name: 'Swap all bling into Krennic Troopers' }),
    );
    const confirm = within(myDecks()).getByRole('group', {
      name: /Confirm swap all for Krennic Troopers/,
    });
    expect(confirm).toHaveTextContent(/Pick list: 2 copies/);
    expect(confirm).toHaveTextContent(/SOR page 3, row 3, column 1/);
    // Nothing is written until confirmed.
    expect((await readDeckLibrary()).customDecks[0]!.pulledCards).toContainEqual({
      setKey: 'SOR',
      baseNumber: 33,
      count: 3,
      variants: { normal: 3 },
    });

    await user.click(within(confirm).getByRole('button', { name: 'Swap all now' }));
    await waitFor(async () => {
      const [deck] = (await readDeckLibrary()).customDecks;
      expect(deck!.pulledCards).toContainEqual({
        setKey: 'SOR',
        baseNumber: 33,
        count: 3,
        variants: { normal: 1, hyperspace: 2 },
      });
    });
    const rows = await db.owned.where('[setKey+base]').equals(['SOR', 33]).toArray();
    expect(rows.map((r) => [r.variant, r.count, r.bulk ?? 0]).sort()).toEqual([
      ['hyperspace', 2, 0],
      ['normal', 3, 0],
    ]);
    expect(await screen.findByText(/Swapped 2 copies into/)).toBeInTheDocument();
  });

  it('changes nothing when the swap is cancelled', async () => {
    const user = userEvent.setup();
    await buildDeck(user);
    await ownTrooper('hyperspace', '299');
    await user.click(
      await within(myDecks()).findByRole('button', { name: /bling potential · 1/i }),
    );
    await user.click(
      within(myDecks()).getByRole('button', {
        name: 'Swap Hyperspace Death Trooper into Krennic Troopers',
      }),
    );
    await user.click(within(myDecks()).getByRole('button', { name: 'Cancel' }));

    expect(
      within(myDecks()).queryByRole('group', { name: /Confirm swap/ }),
    ).not.toBeInTheDocument();
    expect((await readDeckLibrary()).customDecks[0]!.pulledCards).toContainEqual({
      setKey: 'SOR',
      baseNumber: 33,
      count: 3,
      variants: { normal: 3 },
    });
  });
});
