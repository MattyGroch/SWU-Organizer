import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { db } from '~/data/db';
import { parseSetCatalog, toLoadedSet } from '~/domain/catalog';
import { createSavedDeck } from '~/domain/decks';
import type { ScanResult } from './useScanner';

// The camera, index and frame loop are replaced; everything after "a card was recognised" is real.
let fire: ((r: ScanResult) => void) | null = null;
let phase = 'holding';
const resume = vi.fn();
const retry = vi.fn();
const next = vi.fn();
/** Whether the page has the frame loop running. */
let active = false;
vi.mock('./useCamera', () => ({
  useCamera: () => ({
    videoRef: { current: null },
    state: 'live',
    start: vi.fn(),
    stop: vi.fn(),
    torchAvailable: false,
    torchOn: false,
    toggleTorch: vi.fn(),
  }),
}));
vi.mock('./useScanIndex', () => ({
  useScanIndex: () => ({ data: { entries: [] }, isError: false }),
}));
vi.mock('./useScanner', () => ({
  useScanner: (opts: { onResult: (r: ScanResult) => void; active: boolean }) => {
    fire = opts.onResult;
    active = opts.active;
    return { phase, rearm: vi.fn(), resume, retry, next };
  },
}));

const { ScanPage } = await import('./ScanPage');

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
        rarity: 'Uncommon',
        printings: [
          { num: '059', variant: 'normal' },
          { num: '059F', variant: 'foil' },
          { num: '324', variant: 'hyperspace' },
        ],
      },
      {
        base: 80,
        name: 'Nameless Scout',
        type: 'Unit',
        aspects: [],
        printings: [{ num: '080', variant: 'normal' }],
      },
    ],
  }),
  new Map(),
);

/** The droid again, reprinted in SHD with the same art. */
const shd = toLoadedSet(
  parseSetCatalog({
    setKey: 'SHD',
    label: 'Shadows of the Galaxy',
    cards: [
      {
        base: 200,
        name: '2-1B Surgical Droid',
        type: 'Unit',
        aspects: [],
        printings: [{ num: '200', variant: 'normal' }],
      },
      {
        base: 201,
        name: 'Some Other Card',
        type: 'Unit',
        aspects: [],
        printings: [{ num: '201', variant: 'normal' }],
      },
    ],
  }),
  new Map(),
);

/** A card given out as two different promos, each also in foil. */
const ash = toLoadedSet(
  parseSetCatalog({
    setKey: 'ASH',
    label: 'ASH',
    cards: [
      {
        base: 59,
        name: 'Leia Organa',
        type: 'Unit',
        aspects: [],
        printings: [
          { num: '059', variant: 'normal' },
          { num: 'P26-238', variant: 'promo', aliases: ['CST-002'] },
          { num: 'P26-238F', variant: 'promo-foil', aliases: ['CST-002F'] },
        ],
      },
    ],
  }),
  new Map(),
);

/** The page, with SOR and any `more` sets. */
function renderPage(more: [string, ReturnType<typeof toLoadedSet>][] = []) {
  const root = createRootRoute();
  const scan = createRoute({
    getParentRoute: () => root,
    path: '/scan',
    component: () => <ScanPage sets={new Map([['SOR', sor], ...more])} />,
  });
  const router = createRouter({
    routeTree: root.addChildren([scan]),
    history: createMemoryHistory({ initialEntries: ['/scan'] }),
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

const match = (num: string, base: number, variant: string, score: number) => ({
  entry: { setKey: 'SOR', num, base, variant },
  index: 0,
  score,
  cardScore: score,
  bits: score,
});

const shdEntry = (num: string, base: number) => ({
  setKey: 'SHD',
  num,
  base,
  variant: 'normal',
});

describe('ScanPage', () => {
  beforeEach(async () => {
    localStorage.clear();
    await db.open();
    await db.intakeBatches.clear();
    await db.intakeLines.clear();
    await db.owned.clear();
    await db.stacks.clear();
    await db.stackCards.clear();
  });

  /** The scanned stack, top first: printing and where it goes. */
  const stack = async () =>
    (await db.stackCards.toArray())
      .sort((a, b) => a.seq - b.seq)
      .map((c) => [c.num, c.fate, c.swapOut?.num ?? null]);

  /** A full pocket: three Normal copies of the droid (a Unit's quota is 3). */
  const fillPocket = () =>
    db.owned.put({
      id: 'SOR:059',
      setKey: 'SOR',
      base: 59,
      num: '059',
      variant: 'normal',
      count: 3,
      updatedAt: 1,
    });

  const scan = async (num: string, variant: string) => {
    renderPage();
    await waitFor(() => expect(fire).not.toBeNull());
    await act(async () => {
      fire!({
        matches: [match(num, 59, variant, 10), match('080', 80, 'normal', 90)],
        at: 1,
        afterGap: true,
        tooClose: false,
      });
    });
  };
  afterEach(() => {
    fire = null;
    phase = 'holding';
    resume.mockClear();
    retry.mockClear();
  });

  it('adds a confident scan to Intake and shows it with Correct and Rescan', async () => {
    renderPage();
    await waitFor(() => expect(fire).not.toBeNull());
    await act(async () => {
      fire!({
        matches: [match('059', 59, 'normal', 10), match('080', 80, 'normal', 90)],
        at: 1,
        afterGap: true,
        tooClose: false,
      });
    });
    expect(await screen.findByRole('heading', { name: /2-1B Surgical Droid/ })).toBeInTheDocument();
    expect(screen.getByTitle('Uncommon')).toHaveAttribute('data-rarity', 'Uncommon');
    expect(screen.getByText('Added to Intake')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Correct' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Rescan' })).toBeInTheDocument();
    // Bulk Scan keeps going: only Quick Scan pauses on each card.
    expect(active).toBe(true);
    expect(screen.queryByRole('button', { name: 'Scan another' })).not.toBeInTheDocument();
    await waitFor(async () => expect(await db.intakeLines.count()).toBe(1));
    expect(await stack()).toEqual([['059', 'binder', null]]);

    // Rescan takes the card back out of the stack.
    await userEvent.click(screen.getByRole('button', { name: 'Rescan' }));
    await waitFor(async () => expect(await stack()).toEqual([]));
  });

  it('scans a deck into its own batch, with no stack and no bulk to mind', async () => {
    await fillPocket();
    renderPage();
    await userEvent.selectOptions(
      await screen.findByRole('combobox', { name: 'Scan mode' }),
      'Deck Scan',
    );
    await waitFor(() => expect(fire).not.toBeNull());
    await act(async () => {
      fire!({
        matches: [match('059', 59, 'normal', 10), match('080', 80, 'normal', 90)],
        at: 1,
        afterGap: true,
        tooClose: false,
      });
    });
    expect(await screen.findByText('Added to the scanned deck')).toBeInTheDocument();
    await waitFor(async () => expect(await db.intakeLines.count()).toBe(1));
    expect((await db.intakeBatches.toArray()).map((b) => b.kind)).toEqual(['deckScan']);
    expect(await stack()).toEqual([]);

    // Rescan takes it back out of the deck.
    await userEvent.click(screen.getByRole('button', { name: 'Rescan' }));
    await waitFor(async () => expect(await db.intakeBatches.count()).toBe(0));
  });

  it('logs every scan in order, one per copy, and corrects one in place', async () => {
    renderPage();
    await waitFor(() => expect(fire).not.toBeNull());
    for (const num of ['059', '080', '059']) {
      await act(async () => {
        fire!({
          matches: [match(num, num === '059' ? 59 : 80, 'normal', 10), match('x', 1, 'normal', 90)],
          at: 1,
          // Each copy is lifted off the stack: a new card, not a re-read.
          afterGap: true,
          tooClose: false,
        });
      });
    }
    await waitFor(async () =>
      expect(await stack()).toEqual([
        ['059', 'binder', null],
        ['080', 'binder', null],
        ['059', 'binder', null],
      ]),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Correct' }));
    await userEvent.click(await screen.findByTitle(/Hyperspace/));
    await waitFor(async () =>
      expect(await stack()).toEqual([
        ['059', 'binder', null],
        ['080', 'binder', null],
        ['324', 'binder', null],
      ]),
    );
  });

  it('adds a copy the binder has no room for without fuss, noting it for bulk', async () => {
    await fillPocket();
    await scan('059', 'normal');
    // Nothing to do about it while scanning: Put away deals with bulk.
    expect(await screen.findByText('Added to Intake')).toBeInTheDocument();
    expect(screen.queryByText(/bulk/i, { ignore: 'option' })).not.toBeInTheDocument();
    await waitFor(async () => expect(await db.intakeLines.count()).toBe(1));
    // Still in the stack in your hand: Put away sets it aside for the bulk box.
    await waitFor(async () => expect(await stack()).toEqual([['059', 'bulk', null]]));
  });

  it('adds a better printing straight away, bumping the weakest copy to bulk', async () => {
    await fillPocket();
    await scan('324', 'hyperspace');
    expect(await screen.findByText('Added to Intake')).toBeInTheDocument();
    expect(screen.queryByText(/bulk/i, { ignore: 'option' })).not.toBeInTheDocument();
    await waitFor(async () => {
      const lines = await db.intakeLines.toArray();
      expect(lines.map((l) => l.num)).toEqual(['324']);
    });
    // Filing it means taking the Normal out of the pocket, for bulk.
    expect(await stack()).toEqual([['324', 'binder', '059']]);
  });

  it('after five misses, offers to look the card up by name instead', async () => {
    phase = 'stuck';
    renderPage();
    expect(
      await screen.findByRole('heading', { name: 'Couldn’t recognise this card' }),
    ).toBeInTheDocument();

    await userEvent.type(screen.getByRole('combobox', { name: /Search cards/ }), 'surgical');
    await userEvent.click(await screen.findByRole('option', { name: /2-1B Surgical Droid/ }));

    await waitFor(async () => {
      const lines = await db.intakeLines.toArray();
      expect(lines.map((l) => l.num)).toEqual(['059']);
    });
    // Scanning resumes once the card is also logged in the stack.
    await waitFor(() => expect(resume).toHaveBeenCalled());
    expect(await screen.findByText('Added to Intake')).toBeInTheDocument();
    // Found by search, it still keeps its place in the stack.
    expect(await stack()).toEqual([['059', 'binder', null]]);
  });

  it('marks the last result as the previous card while stuck on a new one', async () => {
    await scan('059', 'normal');
    expect(await screen.findByText('Added to Intake')).toBeInTheDocument();
    expect(screen.queryByText(/Previous card/)).not.toBeInTheDocument();
    // The next card won't read: the droid still shows, but plainly as the card before.
    phase = 'stuck';
    // Any re-render picks the new phase up from the mocked scanner.
    const mode = screen.getByRole('combobox', { name: 'Scan mode' });
    await userEvent.selectOptions(mode, 'Quick Scan');
    await userEvent.selectOptions(mode, 'Bulk Scan');
    expect(await screen.findByText('Previous card — not the one in view')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /2-1B Surgical Droid/ })).toBeInTheDocument();
  });

  it('or skips it, adding nothing', async () => {
    phase = 'stuck';
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Skip this card' }));
    expect(resume).toHaveBeenCalled();
    expect(await db.intakeLines.count()).toBe(0);
  });

  it('asks when unsure, and "Yes, add it" adds the card', async () => {
    renderPage();
    await waitFor(() => expect(fire).not.toBeNull());
    await act(async () => {
      fire!({
        matches: [match('059', 59, 'normal', 10), match('080', 80, 'normal', 15)],
        at: 1,
        afterGap: true,
        tooClose: false,
      });
    });
    expect(await screen.findByText(/Not sure — is this the right card/)).toBeInTheDocument();
    expect(await db.intakeLines.count()).toBe(0);
    // Unsure, but already in the stack in your hand.
    await waitFor(async () => expect(await stack()).toEqual([['059', 'unsure', null]]));

    await userEvent.click(screen.getByRole('button', { name: 'Yes, add it' }));
    await waitFor(async () => expect(await db.intakeLines.count()).toBe(1));
    expect(await stack()).toEqual([['059', 'binder', null]]);
    expect(await screen.findByText('Added to Intake')).toBeInTheDocument();
  });

  it('asks which set when the index knows the same art in another set, however sure the read', async () => {
    renderPage([['SHD', shd]]);
    await waitFor(() => expect(fire).not.toBeNull());
    await act(async () => {
      fire!({
        // A confident read: the SHD copy never even made the shortlist.
        matches: [match('059', 59, 'normal', 10), match('080', 80, 'normal', 90)],
        at: 1,
        afterGap: true,
        tooClose: false,
        twins: [
          { setKey: 'SHD', num: '200', base: 200, variant: 'normal' },
          // Close art, but a different card: never offered.
          { setKey: 'SHD', num: '201', base: 201, variant: 'normal' },
        ],
      });
    });
    expect(await screen.findByText(/looks the same in more than one set/)).toBeInTheDocument();
    expect(await db.intakeLines.count()).toBe(0);
    const choices = screen.getAllByRole('button', { name: /^S[OH][RD] #/ });
    expect(choices.map((b) => b.textContent)).toEqual(['SOR #059', 'SHD #200']);

    await userEvent.click(screen.getByRole('button', { name: 'SHD #200' }));
    await waitFor(async () =>
      expect((await db.intakeLines.toArray()).map((l) => `${l.setKey}:${l.num}`)).toEqual([
        'SHD:200',
      ]),
    );
    expect(await stack()).toEqual([['200', 'binder', null]]);
  });

  it('with a set chosen up front, files a reprint in that set without asking', async () => {
    renderPage([['SHD', shd]]);
    await waitFor(() => expect(fire).not.toBeNull());
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Set' }), 'SHD');
    await act(async () => {
      fire!({
        matches: [match('059', 59, 'normal', 10), match('080', 80, 'normal', 90)],
        at: 1,
        afterGap: true,
        tooClose: false,
        twins: [{ setKey: 'SHD', num: '200', base: 200, variant: 'normal' }],
      });
    });
    expect(await screen.findByText('Added to Intake')).toBeInTheDocument();
    expect(screen.queryByText(/looks the same in more than one set/)).toBeNull();
    expect((await db.intakeLines.toArray()).map((l) => `${l.setKey}:${l.num}`)).toEqual([
      'SHD:200',
    ]);
  });

  it('with a set chosen up front, its reprint elsewhere is not a rival: no "right card?" question', async () => {
    renderPage([['SHD', shd]]);
    await waitFor(() => expect(fire).not.toBeNull());
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Set' }), 'SHD');
    await act(async () => {
      fire!({
        // Globally the SOR printing barely leads the SHD one (a near-twin)...
        matches: [match('059', 59, 'normal', 10), match('080', 80, 'normal', 12)],
        at: 1,
        afterGap: true,
        tooClose: false,
        twins: [{ setKey: 'SHD', num: '200', base: 200, variant: 'normal' }],
        // ...but inside SHD the card stands well clear of everything else.
        inSet: [
          { ...match('200', 200, 'normal', 12), entry: shdEntry('200', 200) },
          { ...match('300', 300, 'normal', 90), entry: shdEntry('300', 300) },
        ],
      });
    });
    expect(await screen.findByText('Added to Intake')).toBeInTheDocument();
    expect(screen.queryByText(/right card/)).toBeNull();
  });

  it('with a set chosen up front, flags a card that is not in it and adds nothing', async () => {
    renderPage([['SHD', shd]]);
    await waitFor(() => expect(fire).not.toBeNull());
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Set' }), 'SHD');
    await act(async () => {
      fire!({
        matches: [match('059', 59, 'normal', 10), match('080', 80, 'normal', 90)],
        at: 1,
        afterGap: true,
        tooClose: false,
      });
    });
    expect(await screen.findByText(/isn't in the set you chose/)).toBeInTheDocument();
    expect(await db.intakeLines.count()).toBe(0);
    expect(await stack()).toEqual([]);
  });

  it('an out-of-set card can still be added on purpose with Correct', async () => {
    renderPage([['SHD', shd]]);
    await waitFor(() => expect(fire).not.toBeNull());
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Set' }), 'SHD');
    await act(async () => {
      fire!({
        matches: [match('059', 59, 'normal', 10), match('080', 80, 'normal', 90)],
        at: 1,
        afterGap: true,
        tooClose: false,
      });
    });
    expect(await screen.findByText(/Correct adds it from another set/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Correct' }));
    await userEvent.click(screen.getByTitle(/^Normal · 059/));
    await waitFor(async () =>
      expect((await db.intakeLines.toArray()).map((l) => `${l.setKey}:${l.num}`)).toEqual([
        'SOR:059',
      ]),
    );
    expect(await stack()).toEqual([['059', 'binder', null]]);
  });

  it('adds a scan straight away when its only twin is a different card', async () => {
    renderPage([['SHD', shd]]);
    await waitFor(() => expect(fire).not.toBeNull());
    await act(async () => {
      fire!({
        matches: [match('059', 59, 'normal', 10), match('080', 80, 'normal', 90)],
        at: 1,
        afterGap: true,
        tooClose: false,
        twins: [{ setKey: 'SHD', num: '201', base: 201, variant: 'normal' }],
      });
    });
    expect(await screen.findByText('Added to Intake')).toBeInTheDocument();
  });

  it('treats the same card read again without being lifted as one card, not a second copy', async () => {
    renderPage();
    await waitFor(() => expect(fire).not.toBeNull());
    const confident = [match('059', 59, 'normal', 10), match('080', 80, 'normal', 90)];
    await act(async () => fire!({ matches: confident, at: 1, afterGap: true, tooClose: false }));
    await waitFor(async () => expect(await db.intakeLines.count()).toBe(1));

    // Refocusing re-fires the scanner on the card still in the rig: nothing more is added.
    await act(async () => fire!({ matches: confident, at: 2, afterGap: false, tooClose: false }));
    await act(async () => fire!({ matches: confident, at: 3, afterGap: false, tooClose: false }));
    expect((await db.intakeLines.toArray())[0]!.count).toBe(1);

    // Lifted out and a second copy put in: that one counts.
    await act(async () => fire!({ matches: confident, at: 4, afterGap: true, tooClose: false }));
    await waitFor(async () => expect((await db.intakeLines.toArray())[0]!.count).toBe(2));
  });

  it('treats a re-read that lands while the first read is still being saved as the same card', async () => {
    renderPage();
    await waitFor(() => expect(fire).not.toBeNull());
    const confident = [match('059', 59, 'normal', 10), match('080', 80, 'normal', 90)];
    // The camera re-fires as fast as it likes: the second read arrives before the first is saved.
    await act(async () => {
      fire!({ matches: confident, at: 1, afterGap: true, tooClose: false });
      fire!({ matches: confident, at: 2, afterGap: false, tooClose: false });
    });
    await waitFor(async () => expect(await db.intakeLines.count()).toBe(1));
    expect((await db.intakeLines.toArray())[0]!.count).toBe(1);
  });

  it('keeps an open "Not sure" question when the same card is read again, so Yes still works', async () => {
    renderPage();
    await waitFor(() => expect(fire).not.toBeNull());
    const unsure = [match('059', 59, 'normal', 10), match('080', 80, 'normal', 15)];
    await act(async () => fire!({ matches: unsure, at: 1, afterGap: true, tooClose: false }));
    expect(await screen.findByText(/Not sure — is this the right card/)).toBeInTheDocument();
    await act(async () => fire!({ matches: unsure, at: 2, afterGap: false, tooClose: false }));

    await userEvent.click(screen.getByRole('button', { name: 'Yes, add it' }));
    await waitFor(async () => expect(await db.intakeLines.count()).toBe(1));
  });

  it('holds an open "Not sure" question when a re-read ranks the cards the other way', async () => {
    renderPage();
    await waitFor(() => expect(fire).not.toBeNull());
    const unsure = [match('059', 59, 'normal', 10), match('080', 80, 'normal', 15)];
    await act(async () => fire!({ matches: unsure, at: 1, afterGap: true, tooClose: false }));
    expect(await screen.findByText(/Not sure — is this the right card/)).toBeInTheDocument();

    // An unsure card flips between its candidates, and the phone moves as the button is
    // reached for: neither replaces the question being answered.
    const flipped = [match('080', 80, 'normal', 10), match('059', 59, 'normal', 15)];
    await act(async () => fire!({ matches: flipped, at: 2, afterGap: true, tooClose: false }));
    expect(screen.getByRole('heading', { name: /2-1B Surgical Droid/ })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Yes, add it' }));
    expect(await screen.findByText('Added to Intake')).toBeInTheDocument();
    const lines = await db.intakeLines.toArray();
    expect(lines.map((l) => [l.num, l.count])).toEqual([['059', 1]]);
  });

  it('adds the same card again after Rescan, with no gap since the first read', async () => {
    renderPage();
    await waitFor(() => expect(fire).not.toBeNull());
    const droid = [match('059', 59, 'normal', 10), match('080', 80, 'normal', 90)];
    await act(async () => fire!({ matches: droid, at: 1, afterGap: true, tooClose: false }));
    expect(await screen.findByRole('heading', { name: /2-1B Surgical Droid/ })).toBeInTheDocument();
    await waitFor(async () => expect(await db.intakeLines.count()).toBe(1));

    await userEvent.click(screen.getByRole('button', { name: 'Rescan' }));
    await waitFor(async () => expect(await db.intakeLines.count()).toBe(0));

    // The card never left the guide, so the scanner reports no gap: it still counts.
    await act(async () => fire!({ matches: droid, at: 2, afterGap: false, tooClose: false }));
    expect(await screen.findByRole('heading', { name: /2-1B Surgical Droid/ })).toBeInTheDocument();
    await waitFor(async () =>
      expect((await db.intakeLines.toArray()).map((l) => [l.num, l.count])).toEqual([['059', 1]]),
    );
  });

  it('clears the result on Rescan rather than showing the scan before it', async () => {
    renderPage();
    await waitFor(() => expect(fire).not.toBeNull());
    const scout = [match('080', 80, 'normal', 10), match('059', 59, 'normal', 90)];
    const droid = [match('059', 59, 'normal', 10), match('080', 80, 'normal', 90)];
    await act(async () => fire!({ matches: scout, at: 1, afterGap: true, tooClose: false }));
    await act(async () => fire!({ matches: droid, at: 2, afterGap: true, tooClose: false }));
    expect(await screen.findByRole('heading', { name: /2-1B Surgical Droid/ })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Rescan' }));
    await waitFor(async () => expect(await db.intakeLines.count()).toBe(1));
    expect(screen.queryByRole('heading', { name: /Nameless Scout/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Rescan' })).not.toBeInTheDocument();
    // The scout is still listed, as an earlier scan.
    expect(screen.getByText('Nameless Scout')).toBeInTheDocument();

    // A second scout read straight after counts — it is not taken for the first re-read.
    await act(async () => fire!({ matches: scout, at: 3, afterGap: false, tooClose: false }));
    expect(await screen.findByRole('heading', { name: /Nameless Scout/ })).toBeInTheDocument();
    await waitFor(async () =>
      expect((await db.intakeLines.toArray()).map((l) => [l.num, l.count])).toEqual([['080', 2]]),
    );
  });

  it('flips the latest scan to foil and back with one tap', async () => {
    await scan('059', 'normal');
    const foil = await screen.findByRole('button', { name: '✦ Foil' });
    expect(foil).toHaveAttribute('aria-pressed', 'false');

    await userEvent.click(foil);
    await waitFor(async () =>
      expect((await db.intakeLines.toArray()).map((l) => l.num)).toEqual(['059F']),
    );
    expect(screen.getByText(/SOR #059F · Foil/)).toBeInTheDocument();
    expect(await stack()).toEqual([['059F', 'binder', null]]);
    expect(screen.getByRole('button', { name: '✦ Foil' })).toHaveAttribute('aria-pressed', 'true');

    await userEvent.click(screen.getByRole('button', { name: '✦ Foil' }));
    await waitFor(async () =>
      expect((await db.intakeLines.toArray()).map((l) => l.num)).toEqual(['059']),
    );
  });

  it('records every scan as its foil printing in Foils mode', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /Foils off/ }));
    expect(screen.getByRole('button', { name: /Foils on/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await waitFor(() => expect(fire).not.toBeNull());
    await act(async () => {
      fire!({
        matches: [match('059', 59, 'normal', 10), match('080', 80, 'normal', 90)],
        at: 1,
        afterGap: true,
        tooClose: false,
      });
    });
    await waitFor(async () =>
      expect((await db.intakeLines.toArray()).map((l) => l.num)).toEqual(['059F']),
    );
    expect(localStorage.getItem('scan.foils')).toBe('1');
  });

  it('records a card with no foil printing as it is, even in Foils mode', async () => {
    localStorage.setItem('scan.foils', '1');
    renderPage();
    await waitFor(() => expect(fire).not.toBeNull());
    await act(async () => {
      fire!({
        matches: [match('080', 80, 'normal', 10), match('059', 59, 'normal', 90)],
        at: 1,
        afterGap: true,
        tooClose: false,
      });
    });
    await waitFor(async () =>
      expect((await db.intakeLines.toArray()).map((l) => l.num)).toEqual(['080']),
    );
    expect(screen.queryByRole('button', { name: '✦ Foil' })).not.toBeInTheDocument();
  });

  it('offers Rescan on the "couldn’t recognise" prompt, for a hiccup like an empty tray', async () => {
    phase = 'stuck';
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Rescan' }));
    expect(retry).toHaveBeenCalled();
    expect(resume).not.toHaveBeenCalled();
    expect(await db.intakeLines.count()).toBe(0);
  });

  describe('a card with several promo versions', () => {
    const scanLeia = async () => {
      renderPage([['ASH', ash]]);
      await waitFor(() => expect(fire).not.toBeNull());
      await act(async () => {
        fire!({
          matches: [
            {
              ...match('P26-238', 59, 'promo', 10),
              entry: { setKey: 'ASH', num: 'P26-238', base: 59, variant: 'promo' },
            },
          ],
          at: 1,
          afterGap: true,
          tooClose: false,
        });
      });
      return screen.findByRole('dialog', { name: 'Which Leia Organa is this?' });
    };
    const lines = async () => (await db.intakeLines.toArray()).map((l) => [l.num, l.variant]);

    it('asks which one, with a picture of each, and adds nothing until answered', async () => {
      const dialog = await scanLeia();
      const pictures = [...dialog.querySelectorAll('img')].map((i) => i.getAttribute('src'));
      // The foils have no picture of their own: each shows its plain promo's.
      expect(pictures).toEqual([
        '/card-art/P26/238.png',
        '/card-art/CST/002.png',
        '/card-art/P26/238.png',
        '/card-art/CST/002.png',
      ]);
      expect(await lines()).toEqual([]);
      expect(active).toBe(false);

      await userEvent.click(within(dialog).getByRole('button', { name: 'Promo CST-002' }));
      await waitFor(async () => expect(await lines()).toEqual([['CST-002', 'promo']]));
      expect(await stack()).toEqual([['CST-002', 'binder', null]]);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

      // The foil button stays with the version picked.
      await userEvent.click(screen.getByRole('button', { name: /Foil$/ }));
      await waitFor(async () => expect(await lines()).toEqual([['CST-002F', 'promo-foil']]));
    });

    it('can be put off and reopened', async () => {
      const dialog = await scanLeia();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Not now' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(await lines()).toEqual([]);
      await userEvent.click(screen.getByRole('button', { name: 'Choose version' }));
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });
  });

  describe('Quick Scan', () => {
    beforeEach(() => localStorage.setItem('scan.mode', 'info'));

    const owned = async () =>
      Object.fromEntries((await db.owned.toArray()).map((r) => [r.num, [r.count, r.bulk ?? 0]]));

    it('adds a card straight to the collection and shows its pocket', async () => {
      await scan('059', 'normal');
      expect(screen.queryByRole('button', { name: /Foils/ })).not.toBeInTheDocument();
      await userEvent.click(await screen.findByRole('button', { name: 'Add to collection' }));
      expect(await screen.findByText('Row 3 · Column 3')).toBeInTheDocument();
      expect(screen.getByText('SOR · Page 5 · Right')).toBeInTheDocument();
      expect(await owned()).toEqual({ '059': [1, 0] });
      // No Intake and nothing to put away: it was filed as it was scanned.
      expect(await db.intakeLines.count()).toBe(0);
      expect(await stack()).toEqual([]);
    });

    it('lists every printing owned, in any set, with where its copies are, decks included', async () => {
      await db.ledger.clear();
      const deck = createSavedDeck(
        [
          {
            role: 'leader',
            setKey: 'SOR',
            baseNumber: 1,
            count: 1,
            name: 'L',
            price: 0,
            ambiguous: false,
          },
          {
            role: 'base',
            setKey: 'SOR',
            baseNumber: 2,
            count: 1,
            name: 'B',
            price: 0,
            ambiguous: false,
          },
        ],
        { name: 'Leia Aggro', physical: false, copies: 1, sourceText: '' },
        { makeId: () => 'd1' },
      );
      if (!deck.ok) throw new Error('deck');
      await db.deckLibrary.put({
        id: 'library',
        json: JSON.stringify({ customDecks: [deck.deck], preconOwnership: {} }),
        updatedAt: 1,
      });
      const home = (setKey: string, num: string, variant: string, where: string, count: number) =>
        db.ledger.put({
          id: `${setKey}:${num}@${where}`,
          setKey,
          base: setKey === 'SOR' ? 59 : 200,
          num,
          variant,
          home: where,
          count,
          updatedAt: 1,
        } as never);
      // Both Normal copies are out in a deck, and a Hyperspace one is in a SHD binder.
      await home('SOR', '059', 'normal', 'deck:d1:main', 2);
      await home('SHD', '200', 'normal', 'binder', 1);
      renderPage([['SHD', shd]]);
      await waitFor(() => expect(fire).not.toBeNull());
      await act(async () => {
        fire!({
          matches: [match('059', 59, 'normal', 10), match('080', 80, 'normal', 90)],
          at: 1,
          afterGap: true,
          tooClose: false,
        });
      });
      expect(await screen.findByText('You own 3 copies')).toBeInTheDocument();
      expect(screen.getByText('2 × SOR #059 · Normal')).toBeInTheDocument();
      expect(screen.getByText('2 Leia Aggro')).toBeInTheDocument();
      expect(screen.getByText('1 × SHD #200 · Normal')).toBeInTheDocument();
      expect(screen.getByText('1 Binder')).toBeInTheDocument();
    });

    it('opens the card in the same dialog as the Binder, read-only, with a way on to binder or list', async () => {
      await db.ledger.clear();
      await db.ledger.put({
        id: 'SOR:059@binder',
        setKey: 'SOR',
        base: 59,
        num: '059',
        variant: 'normal',
        home: 'binder',
        count: 1,
        updatedAt: 1,
      });
      await scan('059', 'normal');
      await userEvent.click(await screen.findByRole('button', { name: 'Details' }));

      const dialog = screen.getByRole('dialog', { name: '2-1B Surgical Droid' });
      expect(within(dialog).getByLabelText('Binder location')).toBeInTheDocument();
      expect(await within(dialog).findByText('You own 1 copy')).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: 'Go to binder' })).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: 'Go to list' })).toBeInTheDocument();
      // Quick Scan has its own Add; the dialog never edits.
      expect(within(dialog).queryByRole('button', { name: /^Add one/ })).not.toBeInTheDocument();

      await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('says so when the card is not owned yet', async () => {
      await db.ledger.clear();
      await scan('059', 'normal');
      expect(await screen.findByText('You don’t own this card yet')).toBeInTheDocument();
    });

    it('says bulk box when the pocket already has a playset', async () => {
      await fillPocket();
      await scan('059', 'normal');
      await userEvent.click(await screen.findByRole('button', { name: 'Add to collection' }));
      expect(await screen.findByText('Bulk box')).toBeInTheDocument();
      expect(await owned()).toEqual({ '059': [4, 1] });
    });

    it('swaps a better printing in, and Undo puts everything back', async () => {
      await fillPocket();
      await scan('324', 'hyperspace');
      await userEvent.click(await screen.findByRole('button', { name: 'Add to collection' }));
      expect(await screen.findByText(/Take out the Normal copy/)).toBeInTheDocument();
      expect(await owned()).toEqual({ '059': [3, 1], '324': [1, 0] });
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(async () => expect(await owned()).toEqual({ '059': [3, 0] }));
    });

    it('pauses on each card until Scan another, so a card in view is read once', async () => {
      await scan('059', 'normal');
      await screen.findByRole('heading', { name: '2-1B Surgical Droid' });
      expect(active).toBe(false);
      // Another read while paused is ignored: the card shown stays the card shown.
      await act(async () => {
        fire!({
          matches: [match('080', 80, 'normal', 10), match('059', 59, 'normal', 90)],
          at: 2,
          afterGap: true,
          tooClose: false,
        });
      });
      expect(screen.queryByRole('heading', { name: 'Nameless Scout' })).not.toBeInTheDocument();
      expect(screen.queryByText('Earlier scans')).not.toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: 'Scan another' }));
      expect(next).toHaveBeenCalled();
      expect(active).toBe(true);
      expect(screen.queryByRole('button', { name: 'Scan another' })).not.toBeInTheDocument();
      await act(async () => {
        fire!({
          matches: [match('080', 80, 'normal', 10), match('059', 59, 'normal', 90)],
          at: 3,
          afterGap: true,
          tooClose: false,
        });
      });
      expect(await screen.findByRole('heading', { name: 'Nameless Scout' })).toBeInTheDocument();
      expect(active).toBe(false);
    });

    it('moves an added card to the printing it is corrected to', async () => {
      await scan('059', 'normal');
      await userEvent.click(await screen.findByRole('button', { name: 'Add to collection' }));
      await screen.findByText('Row 3 · Column 3');
      await userEvent.click(screen.getByRole('button', { name: '✦ Foil' }));
      await waitFor(async () => expect(await owned()).toEqual({ '059F': [1, 0] }));
    });
  });
});
