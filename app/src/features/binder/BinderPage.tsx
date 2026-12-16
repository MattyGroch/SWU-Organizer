import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { defaultPrinting, printingFor } from '~/data/inventory';
import { addToBulk, addToPocket, fillPocket, restoreCard } from '~/data/pocket';
import { setKeepOut } from '~/data/keepOut';
import { unhouseFromPocket } from '~/data/unhoused';
import {
  setNameWithoutKey,
  toSearchCatalog,
  artNumber,
  artUrl,
  variantForHotkey,
  variantLabel,
  type LoadedSet,
  type Printing,
  type SetManifestEntry,
  type VariantSlug,
} from '~/domain/catalog';
import { decksHoldingInSet, heldInSet, type DeckHold } from '~/domain/deckBuild';
import { NO_HOMES, ownedFor, pocketCounts, quotaForCard, weakestVariant } from '~/domain/ownership';
import type { Card } from '~/domain/types';
import type { SearchCatalog, SearchSuggestion } from '~/domain/search';

import { AddToBulkDialog } from './AddToBulkDialog';
import { BinderGrid } from './BinderGrid';
import { BinderLayoutToggle, BinderZoomToggle } from './BinderToggles';
import {
  activeFilterCount,
  buildCardRows,
  collectionTotals,
  missingListSummary,
  missingListText,
  type Filters,
} from './cardRows';
import { CardTable } from './CardTable';
import { CollectionProgress } from './CollectionProgress';
import { FilterBar } from './FilterBar';
import { CardCopies } from '~/features/card/CardCopies';
import { CardDetailDialog } from '~/features/card/CardDetailDialog';
import { SelectedCardPanel } from './SelectedCardPanel';
import { BuyListDialog } from './BuyListDialog';
import { SetVisibility } from './SetVisibility';
import { ShortcutsDialog } from './ShortcutsDialog';
import { SpreadPager } from './SpreadPager';
import { SwipePage } from './SwipePage';
import { isTypingTarget, resolveShortcut } from './shortcuts';
import { useBinder } from './useBinder';
import { useSetOwnership } from './useOwnership';
import {
  binderEntries,
  DEFAULT_HIDDEN_SETS,
  promoArtKey,
  useHiddenSets,
  usePromoArt,
  writePromoArt,
} from '~/data/binderSettings';
import { useDeckLibrary } from '~/features/decks/useDeckLibrary';
import { BulkEditDialog } from '~/features/bulk/BulkEditDialog';
import { CardSearch } from '~/features/search/CardSearch';
import { InventorySubnav } from '~/features/inventory/InventoryNav';
import { useInventoryNavigate } from '~/features/inventory/inventoryNavigate';
import { useSharedCollection } from '~/data/shared';
import {
  readBinderLayout,
  readBinderZoom,
  readFilters,
  readPosition,
  rememberBinderLayout,
  rememberBinderZoom,
  rememberFilters,
  rememberPosition,
  type BinderLayout,
  type BinderZoom,
} from '~/features/inventory/lastPlace';
import type { InventoryView } from '~/features/inventory/views';
import { formatUsd } from '~/ui/format';
import { SetBadge } from '~/ui/SetBadge';
import { useToast } from '~/ui/toastContext';
import { useNarrow } from '~/ui/useNarrow';
import { accentText, setAccent } from './setAccent';
import styles from './BinderPage.module.css';

const NO_DECKS: readonly DeckHold[] = [];

type Props = {
  set: LoadedSet;
  entries: SetManifestEntry[];
  /** The binder spread, or the card list. Phones always get the list. */
  view: InventoryView;
  /** Every set already resolved, so search can span the whole collection. */
  loadedSets: Map<string, LoadedSet>;
  /** Base number from `?card=` — selected on arrival and paged to. */
  selectCard?: number;
};

/** The picture for a card's dialog: its plain printing, or the first one it has. */
function detailArt(set: LoadedSet, base: number): string | undefined {
  const printings = set.printingsByBase.get(base) ?? [];
  const printing = printings.find((p) => p.variant === 'normal') ?? printings[0];
  return printing ? artUrl(set.setKey, artNumber(printings, printing)) : undefined;
}

export function BinderPage({ set, entries, view, loadedSets, selectCard }: Props) {
  const navigate = useInventoryNavigate();
  /** A share link: someone else's binder, to look through but not change. */
  const shared = useSharedCollection() !== null;
  /**
   * The binder is a showcase: new cards come in through Intake and leave through decks, so
   * changing it by hand is a failsafe behind the Edit toggle. A shared binder has none.
   */
  const [editing, setEditing] = useState(false);
  /**
   * The card detail dialog. Only a click or tap opens it: arrow keys and a `?card=` link
   * select a card without covering the pocket they point at.
   */
  const [detailOpen, setDetailOpen] = useState(false);
  const readOnly = shared || !editing;
  const binder = useBinder(set);
  const ownership = useSetOwnership(set.setKey);
  const searchInputRef = useRef<HTMLInputElement>(null);
  /** Phones get a shorter stack of controls, so the card table has the screen. */
  const narrow = useNarrow();
  const showBinder = view === 'binder';
  /** A desktop chooses between the spread and one page; a phone only has room for a page. */
  const [layout, setLayoutState] = useState<BinderLayout>(readBinderLayout);
  const setLayout = useCallback((next: BinderLayout) => {
    setLayoutState(next);
    rememberBinderLayout(next);
  }, []);
  const onePage = narrow || layout === 'page';
  const [zoom, setZoomState] = useState<BinderZoom>(readBinderZoom);
  const setZoom = useCallback((next: BinderZoom) => {
    setZoomState(next);
    rememberBinderZoom(next);
  }, []);
  const moreRef = useRef<HTMLDetailsElement>(null);
  const [filters, setFiltersState] = useState<Filters>(readFilters);
  /** Filters survive leaving the tab: they are kept for the next visit. */
  const setFilters = useCallback((next: Filters) => {
    setFiltersState(next);
    rememberFilters(next);
  }, []);
  const activeFilters = activeFilterCount(filters);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [hideSetsOpen, setHideSetsOpen] = useState(false);
  const [buyListOpen, setBuyListOpen] = useState(false);
  /** The filter panel, opened from the funnel: open to start with on desktop, where it fits. */
  const [filtersOpen, setFiltersOpen] = useState(() => !narrow);
  /** A copy refused by a full pocket, waiting for confirmation to go in the bulk box. */
  const [pendingBulk, setPendingBulk] = useState<{ card: Card; printing: Printing } | null>(null);
  const hasQueryRef = useRef(false);
  const showToast = useToast();

  const hiddenSets = useHiddenSets();
  const promoArt = usePromoArt();
  const hidden = useMemo(() => hiddenSets ?? new Set(DEFAULT_HIDDEN_SETS), [hiddenSets]);
  /** Sets with a binder — the picker, `[`/`]` and search only ever go to these. */
  const visibleEntries = useMemo(() => binderEntries(entries, hidden), [entries, hidden]);

  // Hiding the set on screen leaves nothing to show here; go to the default binder.
  useEffect(() => {
    if (hiddenSets && !visibleEntries.some((e) => e.key === set.setKey)) {
      void navigate({ place: 'home' });
    }
  }, [hiddenSets, visibleEntries, set.setKey, navigate]);

  /** Sets that have a binder, and the ones hidden — for whole-collection mass edits. */
  const binderSets = visibleEntries;
  const hiddenSetKeys = useMemo(
    () => [...hidden].filter((key) => entries.some((e) => e.key === key)),
    [hidden, entries],
  );

  const searchCatalogs = useMemo<SearchCatalog[]>(
    () =>
      [...loadedSets.values()]
        .filter((loaded) => visibleEntries.some((e) => e.key === loaded.setKey))
        .map(toSearchCatalog),
    [loadedSets, visibleEntries],
  );

  const { library } = useDeckLibrary();
  /** What built decks hold of this set's cards, by the home each copy returns to. */
  const held = useMemo(() => heldInSet(library, set.setKey), [library, set.setKey]);
  const deckHolds = useMemo(() => decksHoldingInSet(library, set.setKey), [library, set.setKey]);

  const rows = useMemo(
    () => buildCardRows(set, ownership, filters, held),
    [set, ownership, filters, held],
  );

  /**
   * Takes copies out of the binder without dropping them: they are still owned, and wait on
   * Intake to be put away again. Without a printing, everything in the pocket goes.
   */
  const unhouse = useCallback(
    (card: Card, variant?: VariantSlug, num?: string) => {
      void unhouseFromPocket(set.setKey, card.Number, variant, undefined, undefined, num).then(
        ({ moved, before }) => {
          if (!moved) return;
          showToast({
            tone: 'info',
            message: `${moved === 1 ? '1 copy' : `${moved} copies`} of ${card.Name} left the binder. ${moved === 1 ? 'It is' : 'They are'} still yours, waiting on Intake for a home.`,
            action: { label: 'Undo', onAction: () => restoreCard(before) },
          });
        },
      );
    },
    [set.setKey, showToast],
  );

  /**
   * The binder only holds a playset. A copy that doesn't fit is refused, unless it beats
   * the pocket's weakest copy: then it goes in and that copy moves to the bulk box.
   */
  const adjustCopies = useCallback(
    (card: Card, printing: Printing, delta: number) => {
      const base = card.Number;
      if (delta < 0) {
        unhouse(card, printing.variant);
        return;
      }
      const playset = quotaForCard({ type: card.Type, maxCopies: card.MaxCopies });
      void addToPocket(set.setKey, base, printing, playset).then((result) => {
        if (result.kind === 'full') {
          showToast({
            tone: 'warning',
            message: `${card.Name} is full (${playset}/${playset}). A ${variantLabel(printing.variant)} doesn't beat anything in the pocket.`,
            action: { label: 'Add to bulk…', onAction: () => setPendingBulk({ card, printing }) },
          });
        } else if (result.kind === 'upgrade') {
          showToast({
            tone: 'info',
            message: `Move the ${variantLabel(result.replaces)} ${card.Name} to the bulk box; the ${variantLabel(printing.variant)} takes its place.`,
            action: { label: 'Undo', onAction: () => restoreCard(result.before) },
          });
        }
      });
    },
    [set.setKey, showToast, unhouse],
  );
  const totals = useMemo(() => collectionTotals(rows), [rows]);
  // The copy buttons take exactly the rows the table shows, so filters decide what goes
  // into a TCGplayer order: filter to Rares, and only missing Rares are copied.
  const toOrder = useMemo(() => missingListSummary(rows), [rows]);

  const goToSet = useCallback(
    (delta: number) => {
      const index = visibleEntries.findIndex((e) => e.key === set.setKey);
      if (index === -1 || visibleEntries.length < 2) return;
      const next = visibleEntries[(index + delta + visibleEntries.length) % visibleEntries.length];
      // No card: a stale `?card=` would select an unrelated card in the set you moved to.
      if (next) void navigate({ place: 'set', setKey: next.key, view });
    },
    [visibleEntries, set.setKey, navigate, view],
  );

  const setIndex = visibleEntries.findIndex((e) => e.key === set.setKey);

  const adjustDefault = useCallback(
    (delta: number) => {
      const card = binder.active?.card;
      if (!card) return;
      const printing = defaultPrinting(set, card.Number);
      if (!printing) return;
      if (delta > 0) {
        adjustCopies(card, printing, delta);
        return;
      }
      // Minus takes the default printing if the pocket has one, else its weakest copy.
      const pocket = pocketCounts(
        ownedFor(ownership, card.Number),
        held.get(card.Number) ?? NO_HOMES,
      ).byVariant;
      const variant = pocket[printing.variant] ? printing.variant : weakestVariant(pocket);
      if (variant) unhouse(card, variant);
    },
    [binder.active, set, adjustCopies, ownership, held, unhouse],
  );

  const adjustPrinting_ = useCallback(
    (printing: Printing, delta: number) => {
      const card = binder.active?.card;
      if (!card) return;
      // A click on one version's − takes that exact printing, one of a card's several promos.
      if (delta < 0) unhouse(card, printing.variant, printing.num);
      else adjustCopies(card, printing, delta);
    },
    [binder.active, adjustCopies, unhouse],
  );

  const toggleKeepOut = useCallback(
    (printing: Printing, keepOut: boolean) => {
      const card = binder.active?.card;
      void setKeepOut(set.setKey, printing.num, keepOut).then((changed) => {
        if (!changed) return;
        showToast({
          tone: 'info',
          message: keepOut
            ? `${card?.Name ?? 'This card'} (${printing.num}) is kept out of decks. Copies already in a deck stay there.`
            : `${card?.Name ?? 'This card'} (${printing.num}) can go into decks again.`,
          action: {
            label: 'Undo',
            onAction: () => void setKeepOut(set.setKey, printing.num, !keepOut),
          },
        });
      });
    },
    [binder.active, set.setKey, showToast],
  );

  const adjustVariant = useCallback(
    (hotkey: number, delta: number) => {
      const card = binder.active?.card;
      const variant = variantForHotkey(hotkey);
      if (!card || !variant) return;
      // Only live for printings this card actually has — SOR units have no Prestige run,
      // and LAW/ASH/HMW list no plain Foil.
      const printing = printingFor(set, card.Number, variant);
      if (printing) adjustCopies(card, printing, delta);
    },
    [binder.active, set, adjustCopies],
  );

  /** Shift+plus — top this card's pocket up to a full playset of its default printing. */
  const fillSelectedPlayset = useCallback(() => {
    const card = binder.active?.card;
    if (!card) return;
    const printing = defaultPrinting(set, card.Number);
    if (!printing) return;

    const playset = quotaForCard({ type: card.Type, maxCopies: card.MaxCopies });
    void fillPocket(set.setKey, card.Number, printing, playset);
  }, [binder.active, set]);

  /**
   * Shift+minus — empty the pocket, with undo rather than a confirmation prompt. The
   * copies are unhoused, not dropped; bulk and deck copies stay.
   */
  const clearSelectedSlot = useCallback(() => {
    const card = binder.active?.card;
    if (card) unhouse(card);
  }, [binder.active, unhouse]);

  /**
   * Routes every pick through the URL, so a same-set and a cross-set result behave
   * identically — both select the card and page the binder to it, and both leave a
   * linkable address behind. Previously the cross-set branch navigated with a `card`
   * param that nothing read, so choosing a card from another set changed set and then
   * did nothing.
   */
  const chooseSuggestion = useCallback(
    (suggestion: SearchSuggestion) => {
      if (suggestion.setKey === set.setKey) {
        // Already here: select directly so the page flip is immediate, and record the
        // position in the URL without stacking history entries.
        binder.selectNumber(suggestion.baseNumber);
        appliedSelectionRef.current = `${set.setKey}:${suggestion.baseNumber}`;
        void navigate(
          { place: 'set', setKey: set.setKey, view, card: suggestion.baseNumber },
          { replace: true },
        );
        return;
      }

      void navigate({
        place: 'set',
        setKey: suggestion.setKey,
        view,
        card: suggestion.baseNumber,
      });
    },
    [set.setKey, navigate, binder, view],
  );

  /**
   * Selects the card named by `?card=`, which also pages the binder to it — `selectNumber`
   * derives the spread from the card's own position.
   *
   * Keyed on the set and the number so arriving from a cross-set search selects there,
   * and so re-selecting the same card after browsing away works.
   */
  const appliedSelectionRef = useRef<string>('');
  useEffect(() => {
    if (selectCard === undefined) return;
    const token = `${set.setKey}:${selectCard}`;
    if (appliedSelectionRef.current === token) return;
    if (!set.byNumber.has(selectCard)) return;

    appliedSelectionRef.current = token;
    binder.selectNumber(selectCard);
  }, [selectCard, set, binder]);

  // Paint the toolbar, tab and table header in the set's accent colour; cleared on leaving the binder.
  useEffect(() => {
    const accent = setAccent(set.setKey);
    const root = document.documentElement;
    if (accent) {
      root.style.setProperty('--set-accent', accent);
      root.style.setProperty('--set-accent-text', accentText(accent));
    } else {
      root.style.removeProperty('--set-accent');
      root.style.removeProperty('--set-accent-text');
    }
    return () => {
      root.style.removeProperty('--set-accent');
      root.style.removeProperty('--set-accent-text');
    };
  }, [set.setKey]);

  // One global key handler, driven by the pure `resolveShortcut` map.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // A modal (import, mass edit) owns the keyboard: without this, `]` or Shift+−
      // pressed inside one would change set or clear a slot in the binder behind it.
      // The card dialog is the exception: it is the selected card, so the editing keys and
      // arrows keep working under it, and Escape just closes it.
      const open = document.querySelector('dialog[open]');
      if (open && !open.hasAttribute('data-card-detail')) return;
      const intent = resolveShortcut(event, {
        typing: isTypingTarget(event.target),
        hasSelection: binder.active !== null,
        hasQuery: hasQueryRef.current,
      });
      if (!intent) return;

      switch (intent.type) {
        case 'showHelp':
          event.preventDefault();
          setHelpOpen(true);
          break;
        case 'focusSearch':
          event.preventDefault();
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
          break;
        case 'submitSearch':
          break;
        case 'clearSelection': {
          if (open) break;
          binder.clearSelection();
          // The deselected cell keeps DOM focus, and with it the purple focus ring — so it
          // still looked selected. Arrows do nothing without a selection, so there is no
          // keyboard position worth keeping on the grid.
          const focused = document.activeElement;
          if (focused instanceof HTMLElement && focused.closest('[role="grid"]')) focused.blur();
          break;
        }
        case 'move':
          event.preventDefault();
          binder.move(intent.direction);
          break;
        case 'stepSpread':
          event.preventDefault();
          if (onePage) binder.stepPage(intent.delta);
          else binder.stepSpread(intent.delta);
          break;
        case 'stepSet':
          event.preventDefault();
          goToSet(intent.delta);
          break;
        case 'adjustDefault':
        case 'adjustVariant':
        case 'fillPlayset':
        case 'clearSlot':
          if (readOnly) break;
          event.preventDefault();
          if (intent.type === 'adjustDefault') adjustDefault(intent.delta);
          else if (intent.type === 'adjustVariant') adjustVariant(intent.hotkey, intent.delta);
          else if (intent.type === 'fillPlayset') fillSelectedPlayset();
          else clearSelectedSlot();
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    binder,
    onePage,
    goToSet,
    adjustDefault,
    adjustVariant,
    fillSelectedPlayset,
    clearSelectedSlot,
    readOnly,
  ]);

  /** Copy buy list: beside the progress on desktop, in More on a phone. */
  const buyListButton = (onClick: () => void) => (
    <div className={styles.copyGroup}>
      <button type="button" className={styles.action} onClick={onClick}>
        Copy buy list
      </button>
    </div>
  );
  const totalsList = (
    <dl className={styles.totals} aria-label="Collection totals">
      <div>
        <dt>Value</dt>
        <dd>{formatUsd(totals.value)}</dd>
      </div>
      <div>
        <dt>To finish</dt>
        <dd>{formatUsd(totals.missingCost)}</dd>
      </div>
    </dl>
  );

  const openCard = (card: Card) => {
    binder.selectCard(card);
    setDetailOpen(true);
  };
  const openNumber = (base: number) => {
    binder.selectNumber(base);
    setDetailOpen(true);
  };

  const table = (
    // Keyed by set so each set's list opens at its own scroll position.
    <CardTable
      key={set.setKey}
      rows={rows}
      selectedBase={binder.active?.card.Number ?? null}
      revealBase={selectCard}
      onSelect={openNumber}
      decks={deckHolds}
      initialScrollTop={readPosition(set.setKey).listTop}
      onScrollTopChange={(listTop) => rememberPosition(set.setKey, { listTop })}
    />
  );

  const setSelect = (
    <select
      className={styles.setSelect}
      aria-label="Card set"
      value={set.setKey}
      onChange={(event) => void navigate({ place: 'set', setKey: event.target.value, view })}
    >
      {visibleEntries.map((entry) => (
        <option key={entry.key} value={entry.key}>
          {entry.label}
        </option>
      ))}
    </select>
  );

  /** Run a More-menu action and fold the menu away. */
  function fromMore(action: () => void) {
    if (moreRef.current) moreRef.current.open = false;
    action();
  }

  return (
    <div className={styles.page}>
      <InventorySubnav
        setKey={set.setKey}
        current={view}
        actions={
          !shared && (
            <button
              type="button"
              className={styles.setSettings}
              aria-label={hidden.size > 0 ? `Hide sets, ${hidden.size} hidden` : 'Hide sets'}
              title={hidden.size > 0 ? `Hide sets — ${hidden.size} hidden` : 'Hide sets'}
              onClick={() => setHideSetsOpen(true)}
            >
              <GearIcon />
            </button>
          )
        }
      >
        {/* The set's name, with a step either way. The picker lies invisibly over the
              name, so clicking the name opens it. */}
        <div className={styles.setHeader}>
          <button
            type="button"
            className={styles.setStep}
            aria-label="Previous set"
            title="Previous set — ["
            disabled={visibleEntries.length < 2}
            onClick={() => goToSet(-1)}
          >
            ‹
          </button>
          <label className={styles.setTitle}>
            <span aria-hidden="true">
              {setNameWithoutKey(set.label, set.setKey)}{' '}
              <SetBadge setKey={set.setKey} current size="large" />
            </span>
            {setSelect}
          </label>
          <button
            type="button"
            className={styles.setStep}
            aria-label="Next set"
            title="Next set — ]"
            disabled={visibleEntries.length < 2}
            onClick={() => goToSet(1)}
          >
            ›
          </button>
        </div>
      </InventorySubnav>

      <div className={styles.toolbar}>
        <CardSearch
          catalogs={searchCatalogs}
          currentSetKey={set.setKey}
          inputRef={searchInputRef}
          onChoose={chooseSuggestion}
          onQueryChange={(query) => {
            hasQueryRef.current = query.trim().length > 0;
          }}
          wideResults
        />

        {!showBinder && (
          <button
            type="button"
            className={styles.filterButton}
            aria-expanded={filtersOpen}
            aria-label={activeFilters > 0 ? `Filters, ${activeFilters} active` : 'Filters'}
            title="Filters"
            onClick={() => setFiltersOpen((open) => !open)}
          >
            <FunnelIcon />
            {activeFilters > 0 && <span className={styles.filterCount}>{activeFilters}</span>}
          </button>
        )}

        {!shared && (
          <button
            type="button"
            className={styles.action}
            aria-pressed={editing}
            title="Edit the binder by hand. Taking a card out sends it to Intake to be put away; it is never dropped."
            onClick={() => setEditing(!editing)}
          >
            Edit
          </button>
        )}

        {!narrow && !readOnly && (
          <button type="button" className={styles.action} onClick={() => setBulkOpen(true)}>
            Mass edit
          </button>
        )}

        {narrow ? (
          <details className={styles.more} ref={moreRef}>
            <summary
              className={styles.moreSummary}
              aria-label={readOnly ? 'More: buy list, totals' : 'More: mass edit, buy list, totals'}
            >
              ⋯
            </summary>
            <div className={styles.morePanel}>
              {!readOnly && (
                <button
                  type="button"
                  className={styles.action}
                  onClick={() => fromMore(() => setBulkOpen(true))}
                >
                  Mass edit
                </button>
              )}
              {/* Beside the progress bar on desktop. */}
              {buyListButton(() => fromMore(() => setBuyListOpen(true)))}
              {totalsList}
            </div>
          </details>
        ) : (
          <button
            type="button"
            className={styles.helpButton}
            aria-label="Keyboard shortcuts"
            aria-keyshortcuts="Shift+?"
            title="Keyboard shortcuts — ?"
            onClick={() => setHelpOpen(true)}
          >
            ?
          </button>
        )}

        {/* Phones: opened, the filters take a full row under search, the funnel and ⋯. */}
        {narrow && !showBinder && filtersOpen && (
          <FilterBar
            filters={filters}
            onChange={setFilters}
            className={styles.inlineFilters}
            bare
          />
        )}
      </div>

      {helpOpen && <ShortcutsDialog onClose={() => setHelpOpen(false)} />}
      {buyListOpen && (
        <BuyListDialog
          copies={toOrder.copies}
          cards={toOrder.cards}
          listText={(mode) => missingListText(rows, set.setKey, mode)}
          onClose={() => setBuyListOpen(false)}
        />
      )}
      {hideSetsOpen && (
        <SetVisibility entries={entries} hidden={hidden} onClose={() => setHideSetsOpen(false)} />
      )}
      {bulkOpen && (
        <BulkEditDialog
          set={set}
          rows={rows}
          filters={filters}
          binderSets={binderSets}
          hiddenSetKeys={hiddenSetKeys}
          onClose={() => setBulkOpen(false)}
        />
      )}
      {pendingBulk && (
        <AddToBulkDialog
          card={pendingBulk.card}
          printing={pendingBulk.printing}
          inBulk={
            ownedFor(ownership, pendingBulk.card.Number).bulkByVariant?.[
              pendingBulk.printing.variant
            ] ?? 0
          }
          onConfirm={() =>
            void addToBulk(set.setKey, pendingBulk.card.Number, pendingBulk.printing)
          }
          onClose={() => setPendingBulk(null)}
        />
      )}

      {detailOpen && binder.active && (
        <CardDetailDialog
          label={binder.active.card.Name}
          artSrc={detailArt(set, binder.active.card.Number)}
          onGoToBinder={
            view === 'binder'
              ? undefined
              : () =>
                  void navigate({
                    place: 'set',
                    setKey: set.setKey,
                    view: 'binder',
                    card: binder.active?.card.Number,
                  })
          }
          onGoToList={
            view === 'list'
              ? undefined
              : () =>
                  void navigate({
                    place: 'set',
                    setKey: set.setKey,
                    view: 'list',
                    card: binder.active?.card.Number,
                  })
          }
          onClose={() => setDetailOpen(false)}
        >
          <SelectedCardPanel
            set={set}
            active={binder.active}
            counts={ownedFor(ownership, binder.active.card.Number)}
            held={held.get(binder.active.card.Number) || NO_HOMES}
            decks={deckHolds.get(binder.active.card.Number) || NO_DECKS}
            quota={quotaForCard({
              type: binder.active.card.Type,
              maxCopies: binder.active.card.MaxCopies,
            })}
            onAdjust={readOnly ? undefined : adjustDefault}
            onAdjustPrinting={readOnly ? undefined : adjustPrinting_}
            onToggleKeepOut={readOnly ? undefined : toggleKeepOut}
            linkDecks={!shared}
            promoArt={promoArt?.[promoArtKey(set.setKey, binder.active.card.Number)]}
            onChoosePromoArt={
              readOnly
                ? undefined
                : (num) =>
                    binder.active && void writePromoArt(set.setKey, binder.active.card.Number, num)
            }
          />
          {/* The copies come from your own ledger, so a share link has none to show. */}
          {!shared && (
            <CardCopies sets={loadedSets} setKey={set.setKey} base={binder.active.card.Number} />
          )}
        </CardDetailDialog>
      )}

      {/* A two-page spread is too wide for a phone, so a phone shows one page at a time,
          turned by dragging it sideways. A desktop can choose either. */}
      {showBinder ? (
        <div className={styles.binderArea}>
          <div className={styles.binderBar}>
            {onePage ? (
              <SpreadPager
                unit="page"
                value={binder.viewPage}
                total={binder.geometry.totalPages}
                onGoTo={binder.goToPage}
                onStep={binder.stepPage}
              />
            ) : (
              <SpreadPager
                unit="spread"
                value={binder.viewSpread}
                total={binder.geometry.totalSpreads}
                onGoTo={binder.goToSpread}
                onStep={binder.stepSpread}
              />
            )}
            {!narrow && (
              <div className={styles.layoutSlot}>
                {layout === 'page' && <BinderZoomToggle zoom={zoom} onChange={setZoom} />}
                <BinderLayoutToggle layout={layout} onChange={setLayout} />
              </div>
            )}
          </div>

          {narrow ? (
            <SwipePage
              page={binder.viewPage}
              canPrev={binder.viewPage > 1}
              canNext={binder.viewPage < binder.geometry.totalPages}
              onStep={binder.stepPage}
            >
              <BinderGrid
                set={set}
                viewSpread={binder.viewSpread}
                active={binder.active}
                ownership={ownership}
                held={held}
                decks={deckHolds}
                focusRequest={binder.focusRequest}
                promoArt={promoArt}
                onSelect={openCard}
                singlePage={binder.viewPage}
              />
            </SwipePage>
          ) : (
            <BinderGrid
              set={set}
              viewSpread={binder.viewSpread}
              active={binder.active}
              ownership={ownership}
              held={held}
              decks={deckHolds}
              focusRequest={binder.focusRequest}
              promoArt={promoArt}
              onSelect={openCard}
              singlePage={onePage ? binder.viewPage : undefined}
              fullWidth={onePage && zoom === 'full'}
            />
          )}
        </div>
      ) : (
        <>
          {!narrow && filtersOpen && <FilterBar filters={filters} onChange={setFilters} bare />}

          {narrow ? (
            <div className={styles.progressSlot}>
              <CollectionProgress totals={totals} compact />
            </div>
          ) : (
            <div className={styles.listHeader}>
              {buyListButton(() => setBuyListOpen(true))}

              <div className={styles.progressSlot}>
                <CollectionProgress totals={totals} />
              </div>

              {totalsList}
            </div>
          )}

          {narrow ? (
            // Swiping the list turns to the next set, wrapping from the last to the first.
            <SwipePage
              page={setIndex}
              canPrev={visibleEntries.length > 1}
              canNext={visibleEntries.length > 1}
              onStep={goToSet}
            >
              {table}
            </SwipePage>
          ) : (
            table
          )}
        </>
      )}
    </div>
  );
}

/** The usual funnel, for the phone's filter button. */
function FunnelIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
      <path
        d="M3 4h18l-7 8.5V19l-4 2v-8.5L3 4z"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** A cog, for the set settings at the sub-nav's right. */
function GearIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" strokeWidth="2" />
      <path
        d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1.08-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}
