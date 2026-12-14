import { useNavigate } from '@tanstack/react-router';
import { useMemo, useState } from 'react';

import { queueDeck, queueMissing } from '~/data/intake';
import { loadOrphans } from '~/features/intake/useIntake';

import { variantLabel, type LoadedSet } from '~/domain/catalog';
import type { DeckUpgrade } from '~/domain/deckUpgrades';
import type { SavedDeck } from '~/domain/decks';
import type { PreconCatalogEntry } from '~/domain/precons';
import type { SetKey } from '~/domain/types';
import { backfillPrecons, tickPrecons, untickPrecons } from '~/data/preconLedger';
import {
  firstPrintingFrom,
  planPreconBackfill,
  preconsTickedTwice,
  preconsToBackfill,
} from '~/domain/preconLedger';
import { useToast } from '~/ui/toastContext';

import type { PrintingsOf } from './DeckBanner';
import { DeckCheck } from './DeckCheck';
import styles from './DecksPage.module.css';
import { PickListDialog } from './PickListDialog';
import { PreconBackfillDialog } from './PreconBackfillDialog';
import { PreconList } from './PreconList';
import { SavedDecks, type DecksView } from './SavedDecks';
import { useDeckCollection, type OwnershipBySet } from './useDeckCollection';
import { useDeckLibrary } from './useDeckLibrary';

type Props = {
  sets: Map<SetKey, LoadedSet>;
  binderOwnership: OwnershipBySet;
  precons: PreconCatalogEntry[];
};

export function DecksPage({ sets, binderOwnership, precons }: Props) {
  const deckLibrary = useDeckLibrary(precons);
  const { library, loading } = deckLibrary;
  const showToast = useToast();
  const navigate = useNavigate();
  const [importing, setImporting] = useState(false);
  const [managingPrecons, setManagingPrecons] = useState(false);
  const [reviewingBackfill, setReviewingBackfill] = useState(false);
  const [backfilling, setBackfilling] = useState(false);
  const [view, setView] = useState<DecksView>('decks');
  const [pickList, setPickList] = useState<{
    id: string;
    mode: 'construct' | 'deconstruct';
  } | null>(null);

  const { lookup, setOrder, owned, homes, unhoused, pullable, quotaOf, prestigePrices } =
    useDeckCollection(sets, binderOwnership, library);

  const printingsOf = useMemo<PrintingsOf>(
    () => (setKey, base) => sets.get(setKey)?.printingsByBase.get(base) ?? [],
    [sets],
  );

  // Owned precons still counted the old way: their cards were never in the inventory.
  const pending = useMemo(() => preconsToBackfill(library, precons), [library, precons]);
  const backfillPlan = useMemo(
    () =>
      reviewingBackfill && pending.length > 0
        ? planPreconBackfill(library, pending, firstPrintingFrom(sets))
        : null,
    [reviewingBackfill, pending, library, sets],
  );

  async function addPreconCards() {
    setBackfilling(true);
    try {
      const result = await backfillPrecons(precons, firstPrintingFrom(sets));
      showToast(
        result.ok
          ? {
              tone: 'success',
              message: `Added ${result.cards} cards from ${result.precons} precons to your inventory.`,
            }
          : { tone: 'danger', message: result.reason },
      );
      if (result.ok) setReviewingBackfill(false);
    } finally {
      setBackfilling(false);
    }
  }

  /** Buying or dropping precons: the inventory and the deck library change together. */
  async function setPreconsOwned(keys: readonly string[], owned: boolean) {
    const entries = precons.filter((p) => keys.includes(p.key));
    const result = owned
      ? await tickPrecons(entries, firstPrintingFrom(sets))
      : await untickPrecons(entries);
    if (result.refused.length > 0) {
      showToast({ tone: 'info', message: result.refused.map((r) => r.reason).join(' ') });
    }
  }

  function onDelete(deck: SavedDeck, index: number) {
    void deckLibrary.deleteDeck(deck.id);
    showToast({
      tone: 'danger',
      message: `Deleted “${deck.name}”.`,
      action: { label: 'Undo', onAction: () => deckLibrary.restoreDeck(deck, index) },
    });
  }

  async function onQueue(deck: SavedDeck) {
    await queueDeck(deck, sets);
    showToast({
      tone: 'info',
      message: `“${deck.name}” queued — check its printings, then add it.`,
    });
    void navigate({ to: '/intake' });
  }

  async function onQueueMissing(deck: SavedDeck) {
    const batchId = await queueMissing(deck, sets, owned);
    if (!batchId) {
      showToast({ tone: 'info', message: `Nothing missing for “${deck.name}”.` });
      return;
    }
    showToast({
      tone: 'info',
      message: `Missing cards for “${deck.name}” queued — check their printings, then add them.`,
    });
    void navigate({ to: '/intake' });
  }

  async function onSwap(deck: SavedDeck, u: DeckUpgrade) {
    const result = await deckLibrary.swap(deck.id, u.setKey, u.baseNumber, u.from, u.to, homes);
    const name = lookup.get(u.setKey)?.byNumber.get(u.baseNumber)?.Name ?? 'the card';
    if (!result) {
      showToast({
        tone: 'info',
        message: `That swap no longer applies to “${deck.name}”. Nothing was changed.`,
      });
      return;
    }
    showToast({
      tone: 'success',
      message:
        `Swapped ${variantLabel(u.to)} ${name} into “${deck.name}”. ` +
        (result.toBulk
          ? `Put the ${variantLabel(u.from)} back in the bulk box.`
          : `Put the ${variantLabel(u.from)} in the binder pocket.`),
    });
  }

  async function onSwapAll(deck: SavedDeck, upgrades: DeckUpgrade[]) {
    const applied = await deckLibrary.swapAll(deck.id, upgrades, homes);
    if (applied.length === 0) {
      showToast({
        tone: 'info',
        message: `Those swaps no longer apply to “${deck.name}”. Nothing was changed.`,
      });
      return;
    }
    const skipped = upgrades.reduce((n, u) => n + u.count, 0) - applied.length;
    showToast({
      tone: 'success',
      message:
        `Swapped ${applied.length} ${applied.length === 1 ? 'copy' : 'copies'} into “${deck.name}”.` +
        (skipped > 0 ? ` ${skipped} no longer applied and were left alone.` : ''),
    });
  }

  const pickListDeck = pickList
    ? (library.customDecks.find((d) => d.id === pickList.id) ?? null)
    : null;

  return (
    <div className={styles.page}>
      {pending.length > 0 && (
        <div className={styles.notice} role="status">
          <span>
            {pending.length} of your precons {pending.length === 1 ? "isn't" : "aren't"} in your
            inventory yet.
          </span>
          <button
            type="button"
            className={styles.noticeButton}
            onClick={() => setReviewingBackfill(true)}
          >
            Review and add their cards
          </button>
        </div>
      )}
      <SavedDecks
        library={library}
        loading={loading}
        lookup={lookup}
        printingsOf={printingsOf}
        owned={owned}
        homes={homes}
        unhoused={unhoused}
        pullable={pullable}
        prestigePrices={prestigePrices}
        onUpdate={(id, patch) => void deckLibrary.updateDeck(id, patch)}
        onDelete={onDelete}
        onOpenPickList={(deck, mode) => setPickList({ id: deck.id, mode })}
        onQueue={(deck) => void onQueue(deck)}
        onQueueMissing={(deck) => void onQueueMissing(deck)}
        onImport={() => setImporting(true)}
        view={view}
        onViewChange={setView}
        onManagePrecons={() => setManagingPrecons(true)}
        onSwap={(deck, u) => void onSwap(deck, u)}
        onSwapAll={(deck, list) => void onSwapAll(deck, list)}
        onAdjustBox={(deck, row, delta, max) => {
          const loan = deck.borrowed?.find(
            (l) => l.setKey === row.setKey && l.baseNumber === row.baseNumber,
          );
          void deckLibrary.adjustBox(deck.id, row.setKey, row.baseNumber, delta, max, homes);
          if (delta < 0 && loan) {
            const precon = library.customDecks.find((d) => d.precon === loan.preconKey)?.name;
            showToast({
              tone: 'success',
              message: `One ${row.name} went back to ${precon ?? 'its precon'}, not the binder.`,
            });
          }
        }}
      />

      {backfillPlan && (
        <PreconBackfillDialog
          plan={backfillPlan}
          tickedTwice={preconsTickedTwice(library, precons).map((p) => p.label)}
          busy={backfilling}
          onConfirm={() => void addPreconCards()}
          onClose={() => setReviewingBackfill(false)}
        />
      )}

      {managingPrecons && (
        <PreconList
          precons={precons}
          ownership={library.preconOwnership}
          onToggle={(key) => void setPreconsOwned([key], (library.preconOwnership[key] ?? 0) <= 0)}
          onSetOwned={(keys, value) => void setPreconsOwned(keys, value)}
          onClose={() => setManagingPrecons(false)}
        />
      )}

      {importing && (
        <DeckCheck
          sets={sets}
          lookup={lookup}
          owned={owned}
          onSave={deckLibrary.addDeck}
          onClose={() => setImporting(false)}
        />
      )}

      {pickList && pickListDeck && (
        <PickListDialog
          // A fresh dialog per open, so choices from a previous one never carry over.
          key={`${pickList.id}:${pickList.mode}`}
          deck={pickListDeck}
          mode={pickList.mode}
          library={library}
          lookup={lookup}
          setOrder={setOrder}
          homes={homes}
          quotaOf={quotaOf}
          onClose={() => setPickList(null)}
          onConstruct={(pulls, takes) => {
            const deckId = pickListDeck.id;
            void (async () => {
              await deckLibrary.construct(deckId, pulls, takes, homes);
              // A build can't tell you a copy it lists isn't in the inventory: it records a
              // placeholder. Say so now, while you still have the cards in your hands.
              const missing = (await loadOrphans()).filter((o) => o.deckId === deckId);
              const count = missing.reduce((sum, o) => sum + o.count, 0);
              if (count > 0) {
                showToast({
                  tone: 'warning',
                  message: `Built, but ${count} ${count === 1 ? 'copy isn’t' : 'copies aren’t'} in your inventory. The deck recorded placeholders. Add the real cards in Intake.`,
                  action: {
                    label: 'Open Intake',
                    onAction: () => void navigate({ to: '/intake' }),
                  },
                });
              }
            })();
          }}
          onDeconstruct={() => deckLibrary.deconstruct(pickListDeck.id, quotaOf)}
        />
      )}
    </div>
  );
}
