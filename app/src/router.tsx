import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  redirect,
  useRouterState,
  type RouterHistory,
} from '@tanstack/react-router';
import type { QueryClient } from '@tanstack/react-query';

import {
  loadedSets,
  manifestQuery,
  newestSetKey,
  prefetchOtherSets,
  preconQuery,
  setQuery,
} from '~/data/catalog';
import { binderEntries, readHiddenSets } from '~/data/binderSettings';
import { sharedQuery } from '~/data/shared';
import type { SetKey } from '~/domain/types';
import { BinderRoute } from '~/routes/BinderRoute';
import { BulkPage } from '~/features/inventory/BulkPage';
import { readLastSet, readLastView } from '~/features/inventory/lastPlace';
import { StatsPage } from '~/features/stats/StatsPage';
import { isInventoryView, type InventoryView } from '~/features/inventory/views';
import { NARROW_QUERY } from '~/ui/useNarrow';
import { DeckEditRoute, DecksRoute, NewDeckRoute } from '~/routes/DecksRoute';
import { AllPage } from '~/features/inventory/AllPage';
import { IntakePage } from '~/features/intake/IntakePage';
import { PromoCheckPage } from '~/features/promoCheck/PromoCheckPage';
import { HistoryPage } from '~/features/history/HistoryPage';
import { LedgerCheckPage } from '~/features/ledger/LedgerCheckPage';
import { PutAwayPage } from '~/features/putAway/PutAwayPage';
import { ScanPage } from '~/features/scan/ScanPage';
import { ShareError, ShareLayout } from '~/features/share/ShareShell';
import { AppShell } from '~/ui/AppShell';
import { Loader } from '~/ui/Loader';

/**
 * Routing exists so the app has addressable state. The legacy app held its view in
 * `useState<'binder' | 'decks'>`, so there was no URL for "SOR, page 12", no back button,
 * and nothing to link to. The scanner needs a real route regardless.
 */

export type RouterContext = { queryClient: QueryClient };

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: function Root() {
    // A share link brings its own frame (no tabs, account or sync: it isn't your collection).
    const sharing = useRouterState({
      select: (state) => state.location.pathname.startsWith('/share/'),
    });
    return sharing ? (
      <Outlet />
    ) : (
      <AppShell>
        <Outlet />
      </AppShell>
    );
  },
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: () => {
    throw redirect({ to: '/inventory' });
  },
});

/**
 * Phones open the Inventory tab on the List: the Binder is there too, one page at a time,
 * but the list is the quicker way in on a small screen.
 */
function defaultView(): InventoryView {
  return typeof window !== 'undefined' && window.matchMedia?.(NARROW_QUERY)?.matches
    ? 'list'
    : 'binder';
}

/**
 * The Inventory tab: wherever you last were in it — the set, and Binder, List, Bulk or Stats —
 * or, the first time (or if that set has since been hidden), the newest set with a binder.
 */
const inventoryIndexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/inventory',
  beforeLoad: async ({ context }) => {
    const lastView = readLastView();
    if (lastView === 'bulk') throw redirect({ to: '/inventory/bulk' });
    if (lastView === 'stats') throw redirect({ to: '/inventory/stats' });
    if (lastView === 'all') throw redirect({ to: '/inventory/all' });
    const entries = await context.queryClient.ensureQueryData(manifestQuery());
    const visible = binderEntries(entries, await readHiddenSets());
    const lastSet = readLastSet();
    const key = visible.some((e) => e.key === lastSet) ? lastSet : newestSetKey(visible);
    throw redirect({
      to: '/inventory/$setKey/$view',
      params: { setKey: key ?? 'SOR', view: lastView ?? defaultView() },
    });
  },
});

const setViewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/inventory/$setKey/$view',
  /**
   * `?card=` names the base number to select on arrival, which is what makes a binder
   * position linkable — "SOR, page 12, Vader selected" is a URL rather than transient
   * component state. Search params are untyped until validated, so an unvalidated one
   * would simply be dropped.
   */
  validateSearch: (search: Record<string, unknown>): { card?: number } => {
    const card = Number(search.card);
    return Number.isInteger(card) && card > 0 ? { card } : {};
  },
  loader: async ({ context, params }) => {
    if (!isInventoryView(params.view)) {
      throw redirect({
        to: '/inventory/$setKey/$view',
        params: { setKey: params.setKey, view: 'binder' },
      });
    }
    const loaded = await loadSetView(context.queryClient, params.setKey, await readHiddenSets());
    // A set hidden from the binder has no pages; send its link to the default binder.
    if (!loaded) throw redirect({ to: '/inventory' });
    return { ...loaded, view: params.view };
  },
  component: function SetViewRouteComponent() {
    const { set, entries, view } = setViewRoute.useLoaderData();
    const { card } = setViewRoute.useSearch();
    return <BinderRoute set={set} entries={entries} view={view} selectCard={card} />;
  },
});

/**
 * The set a Binder or List page shows, with every manifest entry — or `undefined` for a set
 * that doesn't exist or is hidden from the binder.
 */
async function loadSetView(queryClient: QueryClient, setKey: string, hidden: ReadonlySet<SetKey>) {
  const entries = await queryClient.ensureQueryData(manifestQuery());
  const entry = entries.find((e) => e.key === setKey);
  if (!entry) return undefined;
  const visible = binderEntries(entries, hidden);
  if (!visible.some((e) => e.key === setKey)) return undefined;

  // Only the active set is awaited; the rest warm in the background so first paint
  // never waits on them.
  const set = await queryClient.ensureQueryData(setQuery(entry));
  prefetchOtherSets(queryClient, entries, setKey);
  return { set, entries };
}

/** Every set's catalog, for the pages that span the whole collection. */
async function loadAllSets(queryClient: QueryClient) {
  const entries = await queryClient.ensureQueryData(manifestQuery());
  await Promise.all(entries.map((entry) => queryClient.ensureQueryData(setQuery(entry))));
  return { entries };
}

/** Links from before the Inventory tab, e.g. `/binder/SOR?card=31`. */
const legacyBinderRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/binder/$setKey',
  beforeLoad: ({ params, location }) => {
    throw redirect({
      to: '/inventory/$setKey/$view',
      params: { setKey: params.setKey, view: 'binder' },
      search: location.search,
    });
  },
});

/** Everything in the bulk box, across every set. */
const bulkRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/inventory/bulk',
  loader: ({ context }) => loadAllSets(context.queryClient),
  component: function BulkRouteComponent() {
    const { entries } = bulkRoute.useLoaderData();
    const { queryClient } = bulkRoute.useRouteContext();
    return <BulkPage entries={entries} sets={loadedSets(queryClient, entries)} />;
  },
});

/** Everything you own, across every set, with where each printing is. */
const allRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/inventory/all',
  loader: ({ context }) => loadAllSets(context.queryClient),
  component: function AllRouteComponent() {
    const { entries } = allRoute.useLoaderData();
    const { queryClient } = allRoute.useRouteContext();
    return <AllPage entries={entries} sets={loadedSets(queryClient, entries)} />;
  },
});

/** Whole-collection numbers: every set's playsets, printings, and what the packs did. */
const statsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/inventory/stats',
  loader: async ({ context }) => ({
    ...(await loadAllSets(context.queryClient)),
    precons: await context.queryClient.ensureQueryData(preconQuery()).catch(() => []),
  }),
  component: function StatsRouteComponent() {
    const { entries, precons } = statsRoute.useLoaderData();
    const { queryClient } = statsRoute.useRouteContext();
    return (
      <StatsPage entries={entries} sets={loadedSets(queryClient, entries)} precons={precons} />
    );
  },
});

const decksRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/decks',
  loader: async ({ context }) => {
    const entries = await context.queryClient.ensureQueryData(manifestQuery());
    // Deck check needs every set, so unlike the binder this route waits for all of them.
    await Promise.all(entries.map((entry) => context.queryClient.ensureQueryData(setQuery(entry))));
    const precons = await context.queryClient.ensureQueryData(preconQuery()).catch(() => []);
    return { entries, precons };
  },
  component: function DecksRouteComponent() {
    const { entries, precons } = decksRoute.useLoaderData();
    const { queryClient } = decksRoute.useRouteContext();
    return <DecksRoute sets={loadedSets(queryClient, entries)} precons={precons} />;
  },
});

/** The deck builder: format, leaders and base, then the editor. Static, so it wins over `$deckId`. */
const newDeckRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/decks/new',
  loader: async ({ context }) => {
    const entries = await context.queryClient.ensureQueryData(manifestQuery());
    await Promise.all(entries.map((entry) => context.queryClient.ensureQueryData(setQuery(entry))));
    return { entries };
  },
  component: function NewDeckRouteComponent() {
    const { entries } = newDeckRoute.useLoaderData();
    const { queryClient } = newDeckRoute.useRouteContext();
    return <NewDeckRoute sets={loadedSets(queryClient, entries)} />;
  },
});

/** One saved deck in the editor. */
const deckEditRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/decks/$deckId',
  loader: async ({ context }) => {
    const entries = await context.queryClient.ensureQueryData(manifestQuery());
    // The card lookup searches every set.
    await Promise.all(entries.map((entry) => context.queryClient.ensureQueryData(setQuery(entry))));
    // Precons take back the cards an edit drops, so the editor needs them too.
    const precons = await context.queryClient.ensureQueryData(preconQuery()).catch(() => []);
    return { entries, precons };
  },
  component: function DeckEditRouteComponent() {
    const { entries, precons } = deckEditRoute.useLoaderData();
    const { deckId } = deckEditRoute.useParams();
    const { queryClient } = deckEditRoute.useRouteContext();
    return (
      <DeckEditRoute sets={loadedSets(queryClient, entries)} precons={precons} deckId={deckId} />
    );
  },
});

const intakeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/intake',
  loader: async ({ context }) => {
    const entries = await context.queryClient.ensureQueryData(manifestQuery());
    // A batch can hold cards from any set, and each line needs its set's printings.
    await Promise.all(entries.map((entry) => context.queryClient.ensureQueryData(setQuery(entry))));
    return { entries };
  },
  component: function IntakeRouteComponent() {
    const { entries } = intakeRoute.useLoaderData();
    const { queryClient } = intakeRoute.useRouteContext();
    return <IntakePage sets={loadedSets(queryClient, entries)} />;
  },
});

const promoCheckRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/promo-check',
  loader: async ({ context }) => {
    const entries = await context.queryClient.ensureQueryData(manifestQuery());
    await Promise.all(entries.map((entry) => context.queryClient.ensureQueryData(setQuery(entry))));
    return { entries };
  },
  component: function PromoCheckRouteComponent() {
    const { entries } = promoCheckRoute.useLoaderData();
    const { queryClient } = promoCheckRoute.useRouteContext();
    return <PromoCheckPage sets={loadedSets(queryClient, entries)} />;
  },
});

const ledgerCheckRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/ledger-check',
  loader: async ({ context }) => {
    const entries = await context.queryClient.ensureQueryData(manifestQuery());
    await Promise.all(entries.map((entry) => context.queryClient.ensureQueryData(setQuery(entry))));
    return { entries };
  },
  component: function LedgerCheckRouteComponent() {
    const { entries } = ledgerCheckRoute.useLoaderData();
    const { queryClient } = ledgerCheckRoute.useRouteContext();
    return <LedgerCheckPage sets={loadedSets(queryClient, entries)} />;
  },
});

const historyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/history',
  loader: async ({ context }) => {
    const entries = await context.queryClient.ensureQueryData(manifestQuery());
    await Promise.all(entries.map((entry) => context.queryClient.ensureQueryData(setQuery(entry))));
    return { entries };
  },
  component: function HistoryRouteComponent() {
    const { entries } = historyRoute.useLoaderData();
    const { queryClient } = historyRoute.useRouteContext();
    return <HistoryPage sets={loadedSets(queryClient, entries)} />;
  },
});

const scanRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/scan',
  loader: async ({ context }) => {
    const entries = await context.queryClient.ensureQueryData(manifestQuery());
    // A scan can be any card in any set: names, printings and binder slots come from here.
    await Promise.all(entries.map((entry) => context.queryClient.ensureQueryData(setQuery(entry))));
    return { entries };
  },
  component: function ScanRouteComponent() {
    const { entries } = scanRoute.useLoaderData();
    const { queryClient } = scanRoute.useRouteContext();
    return <ScanPage sets={loadedSets(queryClient, entries)} />;
  },
});

const putAwayRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/put-away/$stackId',
  loader: async ({ context }) => {
    const entries = await context.queryClient.ensureQueryData(manifestQuery());
    // A stack can hold any set; filing needs every set's names and binder order.
    await Promise.all(entries.map((entry) => context.queryClient.ensureQueryData(setQuery(entry))));
    return { entries };
  },
  component: function PutAwayRouteComponent() {
    const { entries } = putAwayRoute.useLoaderData();
    const { stackId } = putAwayRoute.useParams();
    const { queryClient } = putAwayRoute.useRouteContext();
    return <PutAwayPage sets={loadedSets(queryClient, entries)} stackId={stackId} />;
  },
});

/**
 * A share link: someone else's collection, read-only — Binder, List, Bulk and Stats, in a
 * shell of its own with a way back to yours. Nothing here reads or writes this device's data.
 */
const shareRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/share/$token',
  component: function ShareRouteComponent() {
    const { token } = shareRoute.useParams();
    const { queryClient } = shareRoute.useRouteContext();
    return <ShareLayout queryClient={queryClient} token={token} />;
  },
});

/** The share's newest set that has a binder, as a phone or a desktop would open it. */
const shareIndexRoute = createRoute({
  getParentRoute: () => shareRoute,
  path: '/',
  beforeLoad: async ({ context, params }) => {
    const shared = await context.queryClient.ensureQueryData(
      sharedQuery(context.queryClient, params.token),
    );
    const entries = await context.queryClient.ensureQueryData(manifestQuery());
    const key = newestSetKey(binderEntries(entries, shared.hiddenSets));
    throw redirect({
      to: '/share/$token/$setKey/$view',
      params: { token: params.token, setKey: key ?? 'SOR', view: defaultView() },
    });
  },
  errorComponent: ShareError,
});

const shareSetViewRoute = createRoute({
  getParentRoute: () => shareRoute,
  path: '$setKey/$view',
  validateSearch: (search: Record<string, unknown>): { card?: number } => {
    const card = Number(search.card);
    return Number.isInteger(card) && card > 0 ? { card } : {};
  },
  loader: async ({ context, params }) => {
    const shared = await context.queryClient.ensureQueryData(
      sharedQuery(context.queryClient, params.token),
    );
    const view = isInventoryView(params.view) ? params.view : 'binder';
    const loaded = await loadSetView(context.queryClient, params.setKey, shared.hiddenSets);
    if (!loaded || view !== params.view) {
      throw redirect({ to: '/share/$token', params: { token: params.token } });
    }
    return { ...loaded, view };
  },
  component: function ShareSetViewRouteComponent() {
    const { set, entries, view } = shareSetViewRoute.useLoaderData();
    const { card } = shareSetViewRoute.useSearch();
    return <BinderRoute set={set} entries={entries} view={view} selectCard={card} />;
  },
  errorComponent: ShareError,
});

const shareBulkRoute = createRoute({
  getParentRoute: () => shareRoute,
  path: 'bulk',
  loader: async ({ context, params }) => {
    await context.queryClient.ensureQueryData(sharedQuery(context.queryClient, params.token));
    return loadAllSets(context.queryClient);
  },
  component: function ShareBulkRouteComponent() {
    const { entries } = shareBulkRoute.useLoaderData();
    const { queryClient } = shareBulkRoute.useRouteContext();
    return <BulkPage entries={entries} sets={loadedSets(queryClient, entries)} />;
  },
  errorComponent: ShareError,
});

const shareAllRoute = createRoute({
  getParentRoute: () => shareRoute,
  path: 'all',
  loader: async ({ context, params }) => {
    await context.queryClient.ensureQueryData(sharedQuery(context.queryClient, params.token));
    return loadAllSets(context.queryClient);
  },
  component: function ShareAllRouteComponent() {
    const { entries } = shareAllRoute.useLoaderData();
    const { queryClient } = shareAllRoute.useRouteContext();
    return <AllPage entries={entries} sets={loadedSets(queryClient, entries)} />;
  },
  errorComponent: ShareError,
});

const shareStatsRoute = createRoute({
  getParentRoute: () => shareRoute,
  path: 'stats',
  loader: async ({ context, params }) => {
    await context.queryClient.ensureQueryData(sharedQuery(context.queryClient, params.token));
    return {
      ...(await loadAllSets(context.queryClient)),
      precons: await context.queryClient.ensureQueryData(preconQuery()).catch(() => []),
    };
  },
  component: function ShareStatsRouteComponent() {
    const { entries, precons } = shareStatsRoute.useLoaderData();
    const { queryClient } = shareStatsRoute.useRouteContext();
    return (
      <StatsPage entries={entries} sets={loadedSets(queryClient, entries)} precons={precons} />
    );
  },
  errorComponent: ShareError,
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  inventoryIndexRoute,
  bulkRoute,
  allRoute,
  statsRoute,
  setViewRoute,
  legacyBinderRoute,
  decksRoute,
  newDeckRoute,
  deckEditRoute,
  intakeRoute,
  promoCheckRoute,
  ledgerCheckRoute,
  historyRoute,
  scanRoute,
  putAwayRoute,
  shareRoute.addChildren([
    shareIndexRoute,
    shareSetViewRoute,
    shareBulkRoute,
    shareAllRoute,
    shareStatsRoute,
  ]),
]);

/** `history` defaults to the browser's; tests pass an in-memory one. */
export function buildRouter(queryClient: QueryClient, history?: RouterHistory) {
  return createRouter({
    routeTree,
    context: { queryClient },
    defaultPreload: 'intent',
    // A route waiting on its sets shows the loader rather than a blank page. It appears
    // after a beat, so a quick load never flashes it, and stays long enough to read once
    // it does.
    defaultPendingComponent: () => <Loader label="Loading card data" />,
    defaultPendingMs: 250,
    defaultPendingMinMs: 600,
    ...(history && { history }),
  });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof buildRouter>;
  }
}
