import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { db } from './data/db';
import { buildRouter } from './router';
import { ToastProvider } from './ui/Toasts';

/**
 * End-to-end over the real stack: route loader → catalog parse → binder render →
 * keyboard adjust → IndexedDB write → live query → UI update.
 *
 * Served from the actual committed catalog rather than fixtures, so a data-shape change
 * fails here too.
 */

const setsDir = join(dirname(fileURLToPath(import.meta.url)), '../public/sets');

/** `<select>` also maps to role="combobox", so disambiguate by accessible name. */
const searchBox = () => screen.getByRole('combobox', { name: 'Search cards by name or number' });

/**
 * A binder cell, scoped to the grid. The selected-card panel's +/- buttons and the
 * table's jump buttons also carry the card's name, so an unscoped query is ambiguous.
 */
const cell = (name: RegExp) => within(screen.getByRole('grid')).getByRole('button', { name });

function serveFromDisk(url: string) {
  const file = url.replace(/^\/sets\//, '');
  return JSON.parse(readFileSync(join(setsDir, file), 'utf8')) as unknown;
}

/** The Binder is a showcase until Edit is on: switch it on to change cards by hand. */
async function enterEditMode(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
}

async function renderApp(path = '/binder/SOR', ready?: () => HTMLElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const router = buildRouter(queryClient, createMemoryHistory({ initialEntries: [path] }));

  render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>,
  );

  // The Binder page shows the grid; the List page, the card table.
  const landmark = path.includes('/list') ? 'table' : 'grid';
  await waitFor(() => expect(ready ? ready() : screen.getByRole(landmark)).toBeInTheDocument(), {
    timeout: 5000,
  });
  return { router };
}

beforeEach(async () => {
  await db.open();
  await db.owned.clear();

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      try {
        return new Response(JSON.stringify(serveFromDisk(url)), { status: 200 });
      } catch {
        return new Response('not found', { status: 404 });
      }
    }),
  );

  // jsdom has no ResizeObserver; the table uses it to size its window.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await db.owned.clear();
  await db.meta.clear();
});

describe('binder, end to end', () => {
  it('loads a real set and renders its first page', async () => {
    await renderApp();

    expect(screen.getByRole('grid')).toHaveAccessibleName('Binder, page 1');
    // SOR #1 is Director Krennic, a Leader.
    expect(cell(/Director Krennic.*Number 1\. Page 1, row 1, column 1/)).toBeInTheDocument();
  });

  it('selects a card and shows its binder location', async () => {
    const user = userEvent.setup();
    await renderApp();

    await user.click(cell(/Director Krennic/));

    const panel = screen.getByRole('heading', { name: 'Director Krennic' }).closest('div')!
      .parentElement!.parentElement!;
    const location = within(panel).getByLabelText('Binder location');
    expect(location).toHaveTextContent('Page1');
    expect(location).toHaveTextContent('Row1');
    expect(location).toHaveTextContent('Column1');
  });

  it('opens the card in a read-only dialog on click, and Edit adds the quantity controls', async () => {
    const user = userEvent.setup();
    await renderApp();

    await user.click(cell(/Director Krennic/));

    const dialog = screen.getByRole('dialog', { name: 'Director Krennic' });
    expect(within(dialog).getByLabelText('Binder location')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /^Add one/ })).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Go to list' })).toBeInTheDocument();
    // Already in the binder: no button to go there.
    expect(within(dialog).queryByRole('button', { name: 'Go to binder' })).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await enterEditMode(user);
    await user.click(cell(/Director Krennic/));
    expect(
      within(screen.getByRole('dialog')).getAllByRole('button', { name: /^Add one/ }).length,
    ).toBeGreaterThan(0);
  });

  it('moves the selection with arrows without opening the dialog, and Go to list jumps to the card', async () => {
    const user = userEvent.setup();
    const { router } = await renderApp();

    await user.click(cell(/Director Krennic/));
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await user.keyboard('{ArrowRight}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(cell(/Director Krennic/));
    await user.click(screen.getByRole('button', { name: 'Go to list' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/inventory/SOR/list'));
    expect(router.state.location.search).toMatchObject({ card: expect.any(Number) });
    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(screen.getByRole('row', { selected: true })).toHaveTextContent('Director Krennic');
  });

  it('adds a copy with the + key and persists it', async () => {
    const user = userEvent.setup();
    await renderApp();
    await enterEditMode(user);

    await user.click(cell(/Director Krennic/));
    await user.keyboard('+');

    await waitFor(() => expect(cell(/Director Krennic.*1 of 1 in binder/)).toBeInTheDocument());

    // Leaders keep two in the binder by default, and the Normal printing is "001".
    const row = await db.owned.get('SOR:001');
    expect(row).toMatchObject({ setKey: 'SOR', base: 1, num: '001', variant: 'normal', count: 1 });
  });

  it('files a Hyperspace copy into the same binder slot via its digit hotkey', async () => {
    const user = userEvent.setup();
    await renderApp();
    await enterEditMode(user);

    await user.click(cell(/Director Krennic/));
    // 3 = hyperspace. SOR Krennic's hyperspace printing is #269.
    await user.keyboard('{3}');

    await waitFor(async () => expect(await db.owned.get('SOR:269')).toBeDefined());
    const row = await db.owned.get('SOR:269');
    expect(row).toMatchObject({ base: 1, variant: 'hyperspace', count: 1 });

    // One slot, one playset — the variant does not create a second binder position.
    await waitFor(() => expect(cell(/Director Krennic.*1 of 1 in binder/)).toBeInTheDocument());
  });

  it('ignores a digit for a printing the card does not have', async () => {
    const user = userEvent.setup();
    await renderApp();

    await user.click(cell(/Director Krennic/));
    // 5 = prestige; SOR has no Prestige run at all.
    await user.keyboard('{5}');

    expect(await db.owned.count()).toBe(0);
  });

  it('caps the pocket at its playset, and a better printing bumps the weakest to bulk', async () => {
    // jsdom implements <dialog> but not its modal API.
    HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
      this.open = true;
    };
    HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) {
      this.open = false;
      this.dispatchEvent(new Event('close'));
    };
    const user = userEvent.setup();
    await renderApp();
    await enterEditMode(user);

    // Every card on SOR page 1 is a Leader; #31 Inferno Four is a Unit (quota 3).
    await user.keyboard('/');
    await user.type(searchBox(), 'Inferno Four');
    await user.keyboard('{Enter}');

    await waitFor(() => expect(cell(/Inferno Four/)).toHaveFocus());
    await user.keyboard('+++++');

    expect(await screen.findAllByText(/Inferno Four is full \(3\/3\)/)).not.toHaveLength(0);
    expect(await db.owned.get('SOR:031')).toMatchObject({ count: 3 });
    expect((await db.owned.get('SOR:031'))!.bulk).toBeUndefined();

    // The refusal offers to file the copy in the bulk box instead, behind a confirmation.
    await user.click((await screen.findAllByRole('button', { name: 'Add to bulk…' }))[0]!);
    const confirm = await screen.findByRole('dialog', { name: /Add a Normal Inferno Four/ });
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect((await db.owned.get('SOR:031'))!.count).toBe(3);

    await user.click((await screen.findAllByRole('button', { name: 'Add to bulk…' }))[0]!);
    await user.click(
      within(await screen.findByRole('dialog', { name: /Add a Normal Inferno Four/ })).getByRole(
        'button',
        { name: 'Add to bulk' },
      ),
    );
    await waitFor(async () =>
      expect(await db.owned.get('SOR:031')).toMatchObject({ count: 4, bulk: 1 }),
    );
    await waitFor(() => expect(cell(/Inferno Four.*3 of 3 in binder\./)).toBeInTheDocument());

    // Hyperspace beats Normal: it goes in, and one Normal moves to the bulk box.
    await user.keyboard('3');
    expect(
      await screen.findByText(/Move the Normal Inferno Four to the bulk box/),
    ).toBeInTheDocument();
    await waitFor(async () =>
      expect(await db.owned.get('SOR:031')).toMatchObject({ count: 4, bulk: 2 }),
    );
    expect(await db.owned.where({ setKey: 'SOR', base: 31, variant: 'hyperspace' }).count()).toBe(
      1,
    );
  });

  it('fills a playset with Shift+plus, respecting the card’s quota', async () => {
    const user = userEvent.setup();
    await renderApp();
    await enterEditMode(user);

    // Krennic is a Leader, so a full playset is one copy, not three.
    await user.click(cell(/Director Krennic/));
    await user.keyboard('{Shift>}+{/Shift}');

    await waitFor(async () => expect(await db.owned.get('SOR:001')).toBeDefined());
    expect((await db.owned.get('SOR:001'))!.count).toBe(1);
  });

  it('fills a Unit to three', async () => {
    const user = userEvent.setup();
    await renderApp();
    await enterEditMode(user);

    await user.keyboard('/');
    await user.type(searchBox(), 'Inferno Four');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(cell(/Inferno Four/)).toHaveFocus());

    await user.keyboard('{Shift>}+{/Shift}');

    await waitFor(() => expect(cell(/Inferno Four.*3 of 3 in binder/)).toBeInTheDocument());
  });

  it('clears a slot with Shift+minus: the copies stay owned, unhoused, and it can be undone', async () => {
    const user = userEvent.setup();
    await renderApp();
    await enterEditMode(user);

    await user.keyboard('/');
    await user.type(searchBox(), 'Inferno Four');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(cell(/Inferno Four/)).toHaveFocus());
    // Two printings of the same card, so undo has a breakdown to restore.
    await user.keyboard('+');
    await user.keyboard('{3}');
    await waitFor(async () => expect(await db.owned.count()).toBe(2));
    const before = await db.owned.toArray();

    await user.keyboard('{Shift>}_{/Shift}');
    // Out of the binder but not dropped: every copy is still owned, waiting on Intake.
    await waitFor(async () => {
      const rows = await db.owned.toArray();
      expect(rows.reduce((n, r) => n + (r.unhoused ?? 0), 0)).toBe(2);
      expect(rows.reduce((n, r) => n + r.count, 0)).toBe(2);
    });

    // It offers a way back rather than a confirmation prompt.
    const undo = await screen.findByRole('button', { name: 'Undo' });
    await user.click(undo);

    // Exactly as it was, printing by printing.
    await waitFor(async () => expect(await db.owned.toArray()).toEqual(before));
  });

  it('is a read-only showcase until Edit is switched on', async () => {
    const user = userEvent.setup();
    await renderApp();

    expect(screen.queryByRole('button', { name: 'Mass edit' })).not.toBeInTheDocument();
    await user.click(cell(/Director Krennic/));
    await user.keyboard('+');
    await new Promise((r) => setTimeout(r, 100));
    expect(await db.owned.count()).toBe(0);

    await enterEditMode(user);
    expect(screen.getByRole('button', { name: 'Edit' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Mass edit' })).toBeInTheDocument();
    await user.keyboard('+');
    await waitFor(async () => expect(await db.owned.count()).toBe(1));

    // Switching it off puts the showcase back.
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.queryByRole('button', { name: 'Mass edit' })).not.toBeInTheDocument();
  });

  it('takes a card out with minus without dropping it: it is unhoused, and undo puts it back', async () => {
    const user = userEvent.setup();
    await db.owned.put({
      id: 'SOR:001',
      setKey: 'SOR',
      base: 1,
      num: '001',
      variant: 'normal',
      count: 1,
      updatedAt: 1,
    });
    await renderApp();
    await enterEditMode(user);

    await user.click(cell(/Director Krennic/));
    await user.keyboard('-');
    await waitFor(async () =>
      expect(await db.owned.get('SOR:001')).toMatchObject({ count: 1, unhoused: 1 }),
    );
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await db.owned.get('SOR:001'))?.unhoused).toBeUndefined());
    expect(await db.owned.get('SOR:001')).toMatchObject({ count: 1 });
  });

  it('moves the selection with arrow keys', async () => {
    const user = userEvent.setup();
    await renderApp();

    await user.click(cell(/Number 1\. Page 1, row 1, column 1/));
    await user.keyboard('{ArrowRight}');

    await waitFor(() => expect(cell(/Number 2\. Page 1, row 1, column 2/)).toHaveFocus());
  });

  it('pages between spreads with , and .', async () => {
    const user = userEvent.setup();
    await renderApp();

    expect(screen.getByRole('grid')).toHaveAccessibleName('Binder, page 1');
    await user.keyboard('.');
    await waitFor(() =>
      expect(screen.getByRole('grid')).toHaveAccessibleName('Binder spread, pages 2 and 3'),
    );

    await user.keyboard(',');
    await waitFor(() => expect(screen.getByRole('grid')).toHaveAccessibleName('Binder, page 1'));
  });

  it('switches a desktop binder to one page at a time, and remembers it', async () => {
    const user = userEvent.setup();
    await renderApp();

    await user.keyboard('.');
    await waitFor(() =>
      expect(screen.getByRole('grid')).toHaveAccessibleName('Binder spread, pages 2 and 3'),
    );

    await user.click(screen.getByRole('radio', { name: /Page/ }));
    expect(screen.getByRole('grid')).toHaveAccessibleName('Binder, page 2');
    expect(localStorage.getItem('inventory:binderLayout')).toBe('page');

    // , and . turn single pages now.
    await user.keyboard('.');
    await waitFor(() => expect(screen.getByRole('grid')).toHaveAccessibleName('Binder, page 3'));

    // Full Size stretches the page across the window, and is only offered for one page.
    await user.click(screen.getByRole('radio', { name: /Full Size/ }));
    expect(screen.getByRole('grid')).toHaveAttribute('data-full', 'true');
    expect(localStorage.getItem('inventory:binderZoom')).toBe('full');
    await user.click(screen.getByRole('radio', { name: /Standard/ }));
    expect(screen.getByRole('grid')).toHaveAttribute('data-full', 'false');

    await user.click(screen.getByRole('radio', { name: /Spread/ }));
    expect(screen.getByRole('grid')).toHaveAccessibleName('Binder spread, pages 2 and 3');
    expect(screen.queryByRole('radiogroup', { name: 'Page size' })).not.toBeInTheDocument();
  });

  it('pages the binder to a card chosen from search', async () => {
    const user = userEvent.setup();
    await renderApp();

    expect(screen.getByRole('grid')).toHaveAccessibleName('Binder, page 1');

    await user.keyboard('/');
    // Inferno Four is #31 — page 3, so the binder has to turn to the 2/3 spread.
    await user.type(searchBox(), 'Inferno Four');
    await user.keyboard('{Enter}');

    await waitFor(() =>
      expect(screen.getByRole('grid')).toHaveAccessibleName('Binder spread, pages 2 and 3'),
    );
    expect(cell(/Inferno Four/)).toHaveFocus();
  });

  it('searches across every set, ranking the current set first', async () => {
    const user = userEvent.setup();
    await renderApp();

    await user.keyboard('/');
    // "Vader" exists in several sets; all should be offered once they have loaded.
    await user.type(searchBox(), 'Vader');

    // Scoped to the suggestion listbox: the set picker's <option>s share the role.
    const suggestions = () =>
      within(screen.getByRole('listbox', { name: 'Card suggestions' })).getAllByRole('option');

    await waitFor(() => {
      const setKeys = suggestions().map((option) => option.textContent?.slice(0, 3));
      expect(new Set(setKeys).size).toBeGreaterThan(1);
    });

    // Whatever else matches, a card from the set you are looking at comes first.
    expect(suggestions()[0]!.textContent).toMatch(/^SOR/);
  });

  it('selects and pages to a card named in the URL', async () => {
    // A binder position is linkable: this is what a cross-set search result navigates to.
    await renderApp('/binder/SOR?card=31');

    await waitFor(() =>
      expect(screen.getByRole('grid')).toHaveAccessibleName('Binder spread, pages 2 and 3'),
    );
    // Focus moves in an effect, which can run just after the page-turn render is visible.
    await waitFor(() => expect(cell(/Inferno Four/)).toHaveFocus());
  });

  it('sends links from before the Inventory tab to the Binder page', async () => {
    const { router } = await renderApp('/binder/SOR?card=31');
    expect(router.state.location.pathname).toBe('/inventory/SOR/binder');
    expect(router.state.location.search).toEqual({ card: 31 });
  });

  it('ignores a card param that is not in the set', async () => {
    await renderApp('/binder/SOR?card=99999');
    expect(screen.getByRole('grid')).toHaveAccessibleName('Binder, page 1');
  });

  it('does not carry a stale card selection into another set', async () => {
    const user = userEvent.setup();
    await renderApp('/binder/SOR?card=31');
    await waitFor(() => expect(cell(/Inferno Four/)).toHaveFocus());

    // `]` moves to the next set; the previous set's card must not follow.
    await user.keyboard(']');

    await waitFor(() => expect(screen.getByRole('grid')).toHaveAccessibleName('Binder, page 1'));
  });

  it('focuses search with / and jumps to the chosen card', async () => {
    const user = userEvent.setup();
    await renderApp();

    await user.keyboard('/');
    const search = searchBox();
    expect(search).toHaveFocus();

    await user.type(search, 'Krennic');
    await user.keyboard('{Enter}');

    await waitFor(() => expect(cell(/Director Krennic/)).toHaveFocus());
  });

  it('does not hijack keys while typing in the search box', async () => {
    const user = userEvent.setup();
    await renderApp();

    await user.keyboard('/');
    await user.type(searchBox(), '3');

    expect(searchBox()).toHaveValue('3');
    expect(await db.owned.count()).toBe(0);
  });
});

describe('sets hidden from the binder', () => {
  it('sends a link to a hidden set to the default binder, and leaves it out of the picker', async () => {
    const { router } = await renderApp('/binder/TS26');
    await waitFor(() => expect(router.state.location.pathname).not.toBe('/binder/TS26'));

    const picker = screen.getByRole('combobox', { name: 'Card set' });
    const options = within(picker)
      .getAllByRole('option')
      .map((o) => o.getAttribute('value'));
    expect(options).not.toContain('TS26');
    expect(options).not.toContain('IBH');
    expect(options).toContain('SOR');
  });

  // jsdom implements <dialog> but not its modal API.
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
      this.open = true;
    };
    HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) {
      this.open = false;
      this.dispatchEvent(new Event('close'));
    };
  });

  const pickerSets = () =>
    within(screen.getByRole('combobox', { name: 'Card set' }))
      .getAllByRole('option')
      .map((o) => o.getAttribute('value'));

  it('can be shown again from Hide sets: Apply saves and closes', async () => {
    const user = userEvent.setup();
    await renderApp();

    await user.click(screen.getByRole('button', { name: /Hide sets/ }));
    await user.click(screen.getByRole('checkbox', { name: /TS26/ }));
    // Only a draft until Apply.
    expect(pickerSets()).not.toContain('TS26');
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(pickerSets()).toContain('TS26'));
    // Apply saves and closes.
    expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument();
  });

  it('drops unapplied ticks on Cancel', async () => {
    const user = userEvent.setup();
    await renderApp();

    await user.click(screen.getByRole('button', { name: /Hide sets/ }));
    await user.click(screen.getByRole('checkbox', { name: /TS26/ }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument();
    expect(pickerSets()).not.toContain('TS26');
  });
});

describe('mass edit', () => {
  // jsdom implements <dialog> but not its modal API.
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
      this.open = true;
    };
    HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) {
      this.open = false;
      this.dispatchEvent(new Event('close'));
    };
  });

  const sorCopies = async () =>
    (await db.owned.where('setKey').equals('SOR').toArray()).reduce((n, r) => n + r.count, 0);

  it('fills exactly the cards the filters show, and undoes', async () => {
    const user = userEvent.setup();
    await renderApp('/inventory/SOR/list');
    await enterEditMode(user);

    await user.click(screen.getByRole('button', { name: 'Legendary' }));
    await user.click(screen.getByRole('button', { name: 'Mass edit' }));
    const dialog = screen.getByRole('dialog', { name: 'Mass edit' });
    expect(dialog).toHaveTextContent(/Legendary/);

    await user.click(within(dialog).getByRole('button', { name: /^Fill to playset/ }));

    await waitFor(async () => expect(await sorCopies()).toBeGreaterThan(0));
    // Only Legendaries were touched.
    const sor = serveFromDisk('/sets/SWU-SOR.json') as {
      cards: Array<{ base: number; rarity: string }>;
    };
    const rarityOf = new Map(sor.cards.map((c) => [c.base, c.rarity]));
    const after = await db.owned.where('setKey').equals('SOR').toArray();
    expect(after.every((r) => rarityOf.get(r.base) === 'Legendary')).toBe(true);

    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await sorCopies()).toBe(0));
  });

  it('can fill across the whole collection, leaving hidden sets alone, with one Undo', async () => {
    const user = userEvent.setup();
    await renderApp('/inventory/SOR/list');
    await enterEditMode(user);

    await user.click(screen.getByRole('button', { name: 'Legendary' }));
    await user.click(screen.getByRole('button', { name: 'Mass edit' }));
    const dialog = screen.getByRole('dialog', { name: 'Mass edit' });
    await user.click(within(dialog).getByRole('radio', { name: 'Whole collection' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent(/TS26/);

    const fill = within(dialog).getByRole('button', { name: /^Fill to playset/ });
    await waitFor(() => expect(fill).toBeEnabled(), { timeout: 5000 });
    await user.click(fill);

    // Sets are edited one after another; the Undo toast appears once all of them are done.
    const undo = await screen.findByRole('button', { name: 'Undo' }, { timeout: 5000 });
    const rows = await db.owned.toArray();
    const sets = new Set(rows.map((r) => r.setKey));
    expect(sets.size).toBeGreaterThan(5);
    expect(sets.has('TS26')).toBe(false);
    for (const setKey of sets) {
      const catalog = serveFromDisk(`/sets/SWU-${setKey}.json`) as {
        cards: Array<{ base: number; rarity: string }>;
      };
      const rarityOf = new Map(catalog.cards.map((c) => [c.base, c.rarity]));
      expect(
        rows.filter((r) => r.setKey === setKey).every((r) => rarityOf.get(r.base) === 'Legendary'),
      ).toBe(true);
    }

    await user.click(undo);
    await waitFor(async () => expect(await db.owned.count()).toBe(0));
  });

  it('erases everything only after typing RESET', async () => {
    const user = userEvent.setup();
    await db.owned.put({
      id: 'HMW:001',
      setKey: 'HMW',
      base: 1,
      num: '001',
      variant: 'normal',
      count: 2,
      updatedAt: 0,
    });
    await renderApp();
    await enterEditMode(user);

    await user.click(screen.getByRole('button', { name: 'Mass edit' }));
    const dialog = screen.getByRole('dialog', { name: 'Mass edit' });
    await user.click(within(dialog).getByText('Reset…'));
    const button = within(dialog).getByRole('button', { name: 'Erase everything' });
    expect(button).toBeDisabled();

    await user.type(within(dialog).getByRole('textbox', { name: /Type RESET/ }), 'RESET');
    await user.click(button);
    await waitFor(async () => expect(await db.owned.count()).toBe(0));
  });

  it('keeps binder shortcuts out of the way while the dialog is open', async () => {
    const user = userEvent.setup();
    await renderApp();
    await enterEditMode(user);
    await user.click(cell(/Director Krennic/));

    await user.click(screen.getByRole('button', { name: 'Mass edit' }));
    await user.keyboard('+');
    expect(await db.owned.count()).toBe(0);
  });
});

describe('shortcuts help', () => {
  it('opens on ? and lists every printing digit', async () => {
    HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
      this.open = true;
    };
    const user = userEvent.setup();
    await renderApp();

    await user.keyboard('?');
    const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(within(dialog).getByText('Fill to a playset')).toBeInTheDocument();
    expect(within(dialog).getByText('Prestige Serialized')).toBeInTheDocument();
  });
});

describe('the bulk box', () => {
  const put = (base: number, num: string, count: number, bulk?: number) =>
    db.owned.put({
      id: `SOR:${num}`,
      setKey: 'SOR',
      base,
      num,
      variant: 'normal',
      count,
      ...(bulk !== undefined && { bulk }),
      updatedAt: 0,
    });

  it('lists what is in the box across sets, and finds a card by name', async () => {
    const user = userEvent.setup();
    await put(31, '031', 5, 2);
    await put(1, '001', 1);
    await renderApp('/inventory/bulk', () => screen.getByRole('table', { name: 'Bulk box' }));

    const table = screen.getByRole('table', { name: 'Bulk box' });
    expect(within(table).getByRole('link', { name: 'Inferno Four' })).toBeInTheDocument();
    // The header row, the section's row, and the card's.
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(screen.getByRole('status')).toHaveTextContent('2 copies of 1 card in the bulk box');

    const section = within(table).getByRole('button', { name: /^Common & Uncommon/ });
    expect(section).toHaveAttribute('aria-expanded', 'true');
    await user.click(section);
    expect(section).toHaveAttribute('aria-expanded', 'false');
    expect(within(table).queryByRole('link', { name: 'Inferno Four' })).not.toBeInTheDocument();
    await user.click(section);
    expect(within(table).getByRole('link', { name: 'Inferno Four' })).toBeInTheDocument();

    await user.type(screen.getByRole('searchbox', { name: 'Search the bulk box' }), 'krennic');
    expect(screen.queryByRole('table', { name: 'Bulk box' })).not.toBeInTheDocument();
  });
});

describe('the stats page', () => {
  it('sums the collection, and the Inventory tab comes back to it', async () => {
    const user = userEvent.setup();
    await db.owned.put({
      id: 'SOR:031',
      setKey: 'SOR',
      base: 31,
      num: '031',
      variant: 'normal',
      count: 4,
      updatedAt: 0,
    });
    const { router } = await renderApp('/inventory/stats', () =>
      screen.getByRole('heading', { name: 'Packs' }),
    );

    const subnav = screen.getByRole('navigation', { name: 'Inventory' });
    expect(within(subnav).getByRole('link', { name: 'Stats' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(subnav).getByRole('link', { name: 'Binder' })).not.toHaveAttribute(
      'aria-current',
    );
    // Four copies of one SOR card: its playset done, so one card complete across all sets.
    expect(screen.getByText('All sets')).toBeInTheDocument();
    expect(screen.getAllByRole('img', { name: /^1 complete/ }).length).toBeGreaterThan(0);
    expect(screen.getByRole('combobox', { name: 'Set' })).toHaveValue('SOR');

    const nav = screen.getByRole('navigation', { name: 'Main' });
    await user.click(within(nav).getByRole('link', { name: 'Decks' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/decks'), { timeout: 5000 });
    await user.click(within(nav).getByRole('link', { name: /Inventory/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/inventory/stats'), {
      timeout: 5000,
    });
  });
});

describe('the Inventory tab remembers where it was left', () => {
  /** Out to Decks and back in through the main nav's Inventory tab. */
  async function leaveAndReturn(user: ReturnType<typeof userEvent.setup>, landmark: string) {
    const nav = screen.getByRole('navigation', { name: 'Main' });
    await user.click(within(nav).getByRole('link', { name: 'Decks' }));
    await waitFor(() => expect(screen.queryByRole(landmark)).not.toBeInTheDocument(), {
      timeout: 5000,
    });
    await user.click(within(nav).getByRole('link', { name: /Inventory/ }));
    await waitFor(() => expect(screen.getByRole(landmark)).toBeInTheDocument(), {
      timeout: 5000,
    });
  }

  it('returns to the same set, binder page and selected card', async () => {
    const user = userEvent.setup();
    const { router } = await renderApp('/inventory/SOR/binder');

    await user.keyboard('.');
    await waitFor(() =>
      expect(screen.getByRole('grid')).toHaveAccessibleName('Binder spread, pages 2 and 3'),
    );
    // Inferno Four is #31, on page 3.
    await user.click(cell(/Inferno Four/));

    await leaveAndReturn(user, 'grid');

    expect(router.state.location.pathname).toBe('/inventory/SOR/binder');
    expect(screen.getByRole('grid')).toHaveAccessibleName('Binder spread, pages 2 and 3');
    // Coming back reselects the card; it does not open the detail dialog over the binder.
    expect(cell(/Inferno Four/)).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('returns to the List rather than the Binder', async () => {
    const user = userEvent.setup();
    const { router } = await renderApp('/inventory/SOR/list');

    await leaveAndReturn(user, 'table');

    expect(router.state.location.pathname).toBe('/inventory/SOR/list');
  });

  it('keeps the list filters', async () => {
    const user = userEvent.setup();
    await renderApp('/inventory/SOR/list');

    await user.type(screen.getByRole('searchbox', { name: 'Filter cards by name' }), 'Krennic');
    await waitFor(() => expect(screen.getByRole('table')).toHaveAccessibleName(/1 rows/));

    await leaveAndReturn(user, 'table');

    expect(screen.getByRole('searchbox', { name: 'Filter cards by name' })).toHaveValue('Krennic');
    expect(screen.getByRole('table')).toHaveAccessibleName(/1 rows/);
  });
});
