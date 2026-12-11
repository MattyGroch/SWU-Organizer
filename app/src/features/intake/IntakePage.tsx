import { Link, useNavigate } from '@tanstack/react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { db, type IntakeLine } from '~/data/db';
import { addDeckCopies } from '~/data/addMissing';
import { printingFor } from '~/data/inventory';
import { rebuildLedger } from '~/data/ledger';
import { restoreCard } from '~/data/pocket';
import {
  dropUnhoused,
  planPutAway,
  putAway,
  type PutAway as PutAwayResult,
  retagCopy,
} from '~/data/unhoused';
import type { HomePlan } from '~/domain/homePlan';
import { quotaForCard } from '~/domain/ownership';
import {
  adjustCardCount,
  buildScannedDeck,
  bulkPreview,
  commitBatch,
  convertToDeckScan,
  discardBatch,
  moveCopy,
  queueScan,
  removeCard,
  resetCard,
  scannedDeckRows,
  sourcePrinting,
} from '~/data/intake';
import {
  artNumber,
  artUrl,
  exactLabel,
  exactShortLabel,
  printingForNumber,
  VARIANTS,
  toSearchCatalog,
  variantLabel,
  variantShortLabel,
  type LoadedSet,
  type Printing,
} from '~/domain/catalog';
import { deckContentsFromRows, type DeckContentsFailureReason } from '~/domain/deckContents';
import type { Orphan } from '~/domain/ledger';
import type { SetKey } from '~/domain/types';
import type { SearchSuggestion } from '~/domain/search';
import { CardSearch } from '~/features/search/CardSearch';
import { StackList } from '~/features/putAway/StackList';
import { startUnhousedWalk } from '~/features/putAway/unhousedStack';
import { useToast } from '~/ui/toastContext';

import styles from './IntakePage.module.css';
import {
  useIntake,
  useOrphans,
  useUnhousedRows,
  type BatchWithLines,
  type UnhousedRow,
} from './useIntake';

type Props = {
  sets: Map<SetKey, LoadedSet>;
};

/**
 * Cards on their way into the collection.
 *
 * Every line starts at a card's Normal printing; the review here is the chance to say
 * "that one is a Hyperspace" before anything counts as owned.
 */
export function IntakePage({ sets }: Props) {
  const { batches, loading } = useIntake();
  const orphans = useOrphans();
  const unhoused = useUnhousedRows();

  return (
    <div className={styles.page}>
      <header className={styles.intro}>
        <h1 className={styles.title}>Intake</h1>
        <p className={`${styles.lead} ${styles.wideOnly}`}>
          Cards waiting to be added to your collection. Every copy starts as Normal: click a
          printing to move one copy onto it. Click N to move one back (from the highest printing
          first), or ↺ to put them all back. Then add the batch.
        </p>
        <p className={`${styles.lead} ${styles.narrowOnly}`}>
          Cards waiting to be added to your collection. Tap Fix to change a card’s printing or
          count, then add the batch.
        </p>
      </header>

      <AddByHand sets={sets} />

      {!loading && batches.length === 0 && (
        <div className={styles.empty}>
          <p>
            Nothing queued. Scanned cards and scanned decks land here; so do a saved deck’s cards
            when you use <strong>Add to collection</strong> on it.
          </p>
          <Link to="/scan" className={styles.primary}>
            Start scanning
          </Link>
        </div>
      )}

      {batches.map((batch) => (
        <Batch key={batch.id} batch={batch} sets={sets} />
      ))}

      {unhoused.length > 0 && <NeedsAHome rows={unhoused} sets={sets} />}

      {orphans.length > 0 && <NotInInventory orphans={orphans} sets={sets} />}

      <PromoVersions sets={sets} />

      <StackList />
    </div>
  );
}

/**
 * Looking a card up by name or number, for a one-off card with no camera involved. The
 * card joins the "Added by hand" batch below at its Normal printing, like a deck's cards;
 * the review is where you say which printing it is, then add the batch.
 */
function AddByHand({ sets }: { sets: Map<SetKey, LoadedSet> }) {
  const showToast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const catalogs = useMemo(() => [...sets.values()].map(toSearchCatalog), [sets]);
  const newest = [...sets.keys()].at(-1) ?? 'SOR';

  async function choose(suggestion: SearchSuggestion) {
    const printings = sets.get(suggestion.setKey)?.exactByBase.get(suggestion.baseNumber) ?? [];
    // A number search that named one printing (a promo, say) starts on it; else on the Normal.
    const named = suggestion.matched ? printingForNumber(printings, suggestion.matched) : undefined;
    const printing = named ?? sourcePrinting(printings);
    if (!printing) {
      showToast({ tone: 'danger', message: `${suggestion.name} has no printing to add.` });
      return;
    }
    try {
      await queueScan(
        {
          setKey: suggestion.setKey,
          base: suggestion.baseNumber,
          num: printing.num,
          variant: printing.variant,
        },
        { kind: 'manual' },
      );
      showToast({
        tone: 'success',
        message: `${suggestion.name} added to “Added by hand” below.`,
      });
    } catch {
      showToast({ tone: 'danger', message: `Could not add ${suggestion.name}.` });
    }
  }

  return (
    <section className={styles.orphans} aria-labelledby="add-by-hand">
      <h2 id="add-by-hand" className={styles.orphansTitle}>
        Add a card by name
      </h2>
      <p className={styles.lead}>
        Look a card up by title or number. It joins a batch below at its Normal printing; set the
        printing there, then add the batch to your collection.
      </p>
      <CardSearch
        catalogs={catalogs}
        currentSetKey={newest}
        inputRef={inputRef}
        onChoose={(suggestion) => void choose(suggestion)}
      />
    </section>
  );
}

/**
 * Copies you own that are in no binder, bulk box or deck yet, such as a card taken out of a
 * deck. Each shows where the pocket rules would put it, and one tap does that.
 */
function NeedsAHome({ rows, sets }: { rows: UnhousedRow[]; sets: Map<SetKey, LoadedSet> }) {
  return (
    <section className={styles.orphans} aria-labelledby="needs-a-home">
      <h2 id="needs-a-home" className={styles.orphansTitle}>
        Needs a home
      </h2>
      <p className={styles.lead}>
        You own these, but they aren’t in a binder, the bulk box or a deck. Put each one away where
        the binder rules say, or send it to the bulk box.
      </p>
      <PutAllAway rows={rows} sets={sets} />
      <ul className={styles.homeList}>
        {rows.map((row) => (
          <UnhousedItem key={`${row.setKey}:${row.num}`} row={row} sets={sets} />
        ))}
      </ul>
    </section>
  );
}

/**
 * "Put all away" starts the put-away walk-through for these cards, the one a scanned stack
 * gets: where each goes, pile by pile, with nothing recorded until you finish it. For when
 * the cards are in your hand. The quieter button files them all by the recommendations
 * with no walk-through, one printing at a time, each planned after the one before it is
 * filed so four copies of a card can't all be promised the same empty pocket.
 */
function PutAllAway({ rows, sets }: { rows: UnhousedRow[]; sets: Map<SetKey, LoadedSet> }) {
  const showToast = useToast();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  async function walk() {
    setBusy(true);
    try {
      const stackId = await startUnhousedWalk(sets);
      if (!stackId) return;
      await navigate({ to: '/put-away/$stackId', params: { stackId } });
    } catch {
      showToast({ tone: 'danger', message: 'Could not start putting them away.' });
    } finally {
      setBusy(false);
    }
  }

  async function putAll() {
    setBusy(true);
    const undone: PutAwayResult[] = [];
    let binder = 0;
    let bulk = 0;
    try {
      for (const row of rows) {
        const card = sets.get(row.setKey)?.cardsByBase.get(row.base);
        const result = await putAway(row, card ? quotaForCard(card) : Infinity);
        if (!result) continue;
        undone.push(result);
        binder += result.binder;
        bulk += result.bulk + result.bumped.length;
      }
      await rebuildLedger();
      if (undone.length === 0) return;
      showToast({
        tone: 'success',
        message: `Put away ${rows.length} ${rows.length === 1 ? 'card' : 'cards'}: ${binder} to the binder, ${bulk} to the bulk box.`,
        action: {
          label: 'Undo',
          onAction: async () => {
            // Latest first, so a card put away twice is rewound through both steps.
            for (const result of [...undone].reverse()) await restoreCard(result.before);
            await rebuildLedger();
          },
        },
      });
    } catch {
      await rebuildLedger();
      showToast({ tone: 'danger', message: 'Could not put every card away.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <p className={`${styles.orphanActions} ${styles.putAll}`}>
      <button type="button" className={styles.primary} disabled={busy} onClick={() => void walk()}>
        Put all away
      </button>
      <button
        type="button"
        className={styles.action}
        disabled={busy}
        title="Record every card where it is recommended, without the step-by-step walk-through"
        onClick={() => void putAll()}
      >
        File without the walk-through
      </button>
    </p>
  );
}

/** Where the plan puts a printing's copies, in words. */
function planText(plan: HomePlan): string {
  const parts: string[] = [];
  if (plan.binder > 0) {
    parts.push(plan.binder === 1 ? '1 to the binder' : `${plan.binder} to the binder`);
  }
  if (plan.bulk > 0) parts.push(`${plan.bulk} to the bulk box`);
  const bumped = plan.bumped.length
    ? `, moving ${plan.bumped.map((v) => variantLabel(v)).join(' and ')} to the bulk box`
    : '';
  return `${parts.join(', ')}${bumped}`;
}

function UnhousedItem({ row, sets }: { row: UnhousedRow; sets: Map<SetKey, LoadedSet> }) {
  const showToast = useToast();
  const card = sets.get(row.setKey)?.cardsByBase.get(row.base);
  const printingLabel = exactLabel(row, sets.get(row.setKey)?.exactByBase.get(row.base) ?? []);
  const quota = card ? quotaForCard(card) : Infinity;
  const [plan, setPlan] = useState<HomePlan | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void planPutAway(row, quota).then((found) => {
      if (!cancelled) setPlan(found);
    });
    return () => {
      cancelled = true;
    };
  }, [row, quota]);

  async function put(force?: 'bulk') {
    setBusy(true);
    try {
      const result = await putAway(row, quota, force);
      if (!result) return;
      await rebuildLedger();
      showToast({
        tone: 'success',
        message: `${card?.name ?? `#${row.base}`} (${printingLabel}): ${planText(result)}.`,
        action: {
          label: 'Undo',
          onAction: async () => {
            await restoreCard(result.before);
            await rebuildLedger();
          },
        },
      });
    } catch {
      showToast({ tone: 'danger', message: 'Could not put that card away.' });
    } finally {
      setBusy(false);
    }
  }

  async function drop(n?: number) {
    setBusy(true);
    try {
      const result = await dropUnhoused(row, n);
      if (!result) return;
      await rebuildLedger();
      showToast({
        tone: 'success',
        message: `Removed ${result.removed} ${result.removed === 1 ? 'copy' : 'copies'} of ${card?.name ?? `#${row.base}`} (${printingLabel}) from your collection.`,
        action: {
          label: 'Undo',
          onAction: async () => {
            await restoreCard(result.before);
            await rebuildLedger();
          },
        },
      });
    } catch {
      showToast({ tone: 'danger', message: 'Could not remove that card.' });
    } finally {
      setBusy(false);
    }
  }

  const label = !plan
    ? 'Put away'
    : plan.binder === 0
      ? 'Put in bulk box'
      : plan.bulk === 0
        ? 'Put in binder'
        : 'Put away';

  return (
    <li className={styles.homeRow}>
      <span className={styles.orphanText}>
        <span>
          <strong>{row.count}×</strong> {card?.name ?? `#${row.base}`} ({row.setKey}),{' '}
          {printingLabel}
        </span>
        {plan && <span className={styles.orphanAdvice}>Recommended: {planText(plan)}</span>}
      </span>
      <span className={styles.orphanActions}>
        <button
          type="button"
          className={styles.primary}
          disabled={busy || !plan}
          onClick={() => void put()}
        >
          {label}
        </button>
        {plan && plan.binder > 0 && (
          <button
            type="button"
            className={styles.action}
            disabled={busy}
            onClick={() => void put('bulk')}
          >
            Bulk box instead
          </button>
        )}
        <button
          type="button"
          className={styles.action}
          disabled={busy}
          title="Not really yours (a miscount, or already in your inventory): take it out of the collection"
          onClick={() => void drop(row.count > 1 ? 1 : undefined)}
        >
          {row.count > 1 ? 'Remove one' : 'Remove'}
        </button>
        {row.count > 1 && (
          <button
            type="button"
            className={styles.action}
            disabled={busy}
            onClick={() => void drop()}
          >
            Remove all
          </button>
        )}
      </span>
    </li>
  );
}

/**
 * Promos with more than one version. The collection records which promo a copy is (`P25-95`
 * or `G25-2`), but copies recorded before that was possible sit under the card's first
 * number, whatever you actually hold. This lists every owned promo of such a card, so each
 * copy can be moved to the version it really is. Nothing here is guessed or counted as
 * waiting: it is only for you to correct.
 */
function PromoVersions({ sets }: { sets: Map<SetKey, LoadedSet> }) {
  const showToast = useToast();
  const [busy, setBusy] = useState(false);
  const owned = useLiveQuery(
    () => db.owned.filter((r) => r.variant === 'promo' || r.variant === 'promo-foil').toArray(),
    [],
  );
  const rows = (owned ?? [])
    .map((row) => {
      const printings = sets.get(row.setKey)?.exactByBase.get(row.base) ?? [];
      const others = printings.filter((p) => p.variant === row.variant && p.num !== row.num);
      return { row, printings, others };
    })
    .filter(({ others }) => others.length > 0)
    .sort(
      (a, b) =>
        a.row.setKey.localeCompare(b.row.setKey) ||
        a.row.base - b.row.base ||
        a.row.num.localeCompare(b.row.num),
    );
  if (rows.length === 0) return null;

  async function move(row: (typeof rows)[number]['row'], to: Printing, name: string) {
    setBusy(true);
    try {
      const result = await retagCopy(row, to);
      if (!result.moved) return;
      await rebuildLedger();
      showToast({
        tone: 'success',
        message: `One ${name} is now recorded as ${to.num}.`,
        action: {
          label: 'Undo',
          onAction: async () => {
            await restoreCard(result.before);
            await rebuildLedger();
          },
        },
      });
    } catch {
      showToast({ tone: 'danger', message: 'Could not change that promo.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className={styles.orphans}>
      <summary className={styles.orphansTitle}>
        Promos with more than one version ({rows.length})
      </summary>
      <p className={styles.lead}>
        These cards have several promos, and the collection keeps them apart. Copies recorded before
        that sit under the first number. If one is really a different version, move it there, one
        copy at a time.
      </p>
      <ul className={styles.homeList}>
        {rows.map(({ row, printings, others }) => {
          const name = sets.get(row.setKey)?.cardsByBase.get(row.base)?.name ?? `#${row.base}`;
          return (
            <li key={row.id} className={styles.homeRow}>
              <span className={styles.orphanText}>
                <span>
                  <strong>{row.count}×</strong> {name} ({row.setKey}), {exactLabel(row, printings)}
                </span>
              </span>
              <span className={styles.orphanActions}>
                {others.map((other) => (
                  <button
                    key={other.num}
                    type="button"
                    className={styles.action}
                    disabled={busy}
                    title={`Record one copy as ${other.num}`}
                    onClick={() => void move(row, other, name)}
                  >
                    Make one {other.num}
                  </button>
                ))}
              </span>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

/**
 * Copies a built deck holds that the collection has no record of owning. Nothing here is
 * added on its own: each is checked by you, then recorded as owned (it stays in the deck),
 * or taken out of the deck if it was never really there.
 */
function NotInInventory({ orphans, sets }: { orphans: Orphan[]; sets: Map<SetKey, LoadedSet> }) {
  return (
    <section className={styles.orphans} aria-labelledby="not-in-inventory">
      <h2 id="not-in-inventory" className={styles.orphansTitle}>
        Deck copies not in your inventory
      </h2>
      <p className={styles.lead}>
        These cards are in a deck’s box, but your collection has no record of owning them. Check
        each one: if you do own it, add it to your inventory (it stays in the deck). If it isn’t
        really there, take it out of the deck.
      </p>
      <ul className={styles.homeList}>
        {orphans.map((orphan) => (
          <OrphanItem
            key={`${orphan.deckId}:${orphan.setKey}:${orphan.baseNumber}:${orphan.variant}`}
            orphan={orphan}
            sets={sets}
          />
        ))}
      </ul>
    </section>
  );
}

function OrphanItem({ orphan, sets }: { orphan: Orphan; sets: Map<SetKey, LoadedSet> }) {
  const showToast = useToast();
  const [busy, setBusy] = useState(false);
  const set = sets.get(orphan.setKey);
  const card = set?.cardsByBase.get(orphan.baseNumber);
  const name = card?.name ?? `#${orphan.baseNumber}`;
  const printing = set ? printingFor(set, orphan.baseNumber, orphan.variant) : undefined;

  async function add() {
    if (!printing) return;
    setBusy(true);
    try {
      const before = await addDeckCopies(orphan.setKey, orphan.baseNumber, printing, orphan.count);
      showToast({
        tone: 'success',
        message: `Added ${orphan.count} ${name} (${variantLabel(orphan.variant)}) to your inventory.`,
        action: { label: 'Undo', onAction: () => restoreCard(before) },
      });
    } catch {
      showToast({ tone: 'danger', message: `Could not add ${name}.` });
      setBusy(false);
    }
  }

  return (
    <li className={styles.homeRow}>
      <span className={styles.orphanText}>
        <span>
          <strong>{orphan.count}×</strong> {name} ({orphan.setKey}), {variantLabel(orphan.variant)}
        </span>
        <span className={styles.orphanAdvice}>
          in <em>{orphan.deckName}</em>
          {!printing && ' · this printing isn’t in the catalog, so it can’t be added here'}
        </span>
      </span>
      <span className={styles.orphanActions}>
        <button
          type="button"
          className={styles.primary}
          disabled={busy || !printing}
          onClick={() => void add()}
        >
          Add to inventory
        </button>
      </span>
    </li>
  );
}

function Batch({ batch, sets }: { batch: BatchWithLines; sets: Map<SetKey, LoadedSet> }) {
  const showToast = useToast();
  const [confirming, setConfirming] = useState<'discard' | 'deck' | null>(null);
  const [busy, setBusy] = useState(false);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const deckScan = batch.kind === 'deckScan';
  // Cards looked up by hand are few: the count sits beside the name, ahead of the printings.
  const qtyFirst = batch.kind === 'manual';
  const scannedDeck = useMemo(
    () => (deckScan ? scannedDeckOf(batch.lines, sets) : null),
    [deckScan, batch.lines, sets],
  );
  const deckName = nameDraft ?? scannedDeck?.suggestedName ?? '';
  const cards = groupByCard(batch.lines);
  const changed = batch.lines
    .filter((l) => l.variant !== 'normal')
    .reduce((sum, l) => sum + l.count, 0);
  const quotaOf = (setKey: SetKey, base: number) => {
    const card = sets.get(setKey)?.cardsByBase.get(base);
    return card ? quotaForCard(card) : Infinity;
  };

  async function build() {
    setBusy(true);
    try {
      const result = await buildScannedDeck(batch.id, deckName, sets, { quotaOf });
      if (!result.ok) {
        showToast({ tone: 'danger', message: SCANNED_DECK_PROBLEM[result.reason] });
        setBusy(false);
        return;
      }
      showToast({
        tone: 'success',
        message: `Saved “${result.deck.name}” and marked it built with ${result.report.copies} cards.`,
      });
    } catch {
      showToast({ tone: 'danger', message: 'Could not build the deck.' });
      setBusy(false);
    }
  }

  async function commit() {
    setBusy(true);
    try {
      const report = await commitBatch(batch.id, { quotaOf });
      const toBulk = report.toBulk
        ? ` ${report.toBulk} ${report.toBulk === 1 ? 'copy goes' : 'copies go'} to the bulk box.`
        : '';
      if (batch.kind === 'manual' || batch.kind === 'scan') {
        showToast({
          tone: 'success',
          message: `Added ${report.copies} ${report.copies === 1 ? 'card' : 'cards'}. ${batch.kind === 'scan' ? 'Put them away with the stack, or under “Needs a home”.' : `Put ${report.copies === 1 ? 'it' : 'them'} away under “Needs a home”.`}`,
        });
        return;
      }
      showToast({
        tone: 'success',
        message:
          (report.deckBuilt
            ? `Added ${report.copies} cards and marked “${batch.label}” built.`
            : `Added ${report.copies} cards to your collection.`) + toBulk,
      });
    } catch {
      showToast({ tone: 'danger', message: 'Could not add the batch.' });
      setBusy(false);
    }
  }

  return (
    <section className={styles.batch} aria-labelledby={`batch-${batch.id}`}>
      <div className={styles.batchHeader}>
        <h2 id={`batch-${batch.id}`} className={styles.batchTitle}>
          {batch.label}
        </h2>
        <span className={styles.badge}>{BADGE[batch.kind]}</span>
        <span className={styles.meta}>
          {batch.copies} {batch.copies === 1 ? 'card' : 'cards'}
          {changed > 0 && ` · ${changed} non-Normal`}
        </span>
      </div>
      {batch.kind === 'deck' && (
        <p className={styles.note}>
          {batch.missingOnly
            ? 'The cards this deck was missing. They go straight into its box, alongside any already there, and your binder counts do not change.'
            : 'These go straight into the deck’s box: the deck is marked built, and your binder counts do not change.'}
        </p>
      )}
      {deckScan && (
        <p className={styles.note}>
          One built deck, scanned. Check the printings, name it and build it: the cards go straight
          into the deck’s box, and your binder counts do not change.
        </p>
      )}

      <div className={styles.tableWrap}>
        <table className={styles.table} aria-label={`${batch.label} cards`}>
          <thead>
            <tr>
              <th scope="col" className={`${styles.resetCol} ${styles.wideOnly}`}>
                <span className="visually-hidden">Reset</span>
              </th>
              <th scope="col">Card</th>
              {qtyFirst ? (
                <>
                  <th scope="col" className={`${styles.center} ${styles.qtyCol}`}>
                    Qty
                  </th>
                  <th scope="col" className={styles.wideOnly}>
                    Printings
                  </th>
                </>
              ) : (
                <>
                  <th scope="col" className={styles.wideOnly}>
                    Printings
                  </th>
                  <th scope="col" className={styles.center}>
                    Qty
                  </th>
                </>
              )}
              <th scope="col">
                <span className="visually-hidden">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {cards.map((card) => (
              <CardRow
                key={`${card.setKey}:${card.base}`}
                batchId={batch.id}
                lines={card.lines}
                set={sets.get(card.setKey)}
                previewBulk={batch.kind === 'scan' || batch.kind === 'manual'}
                qtyFirst={qtyFirst}
              />
            ))}
          </tbody>
        </table>
      </div>

      {scannedDeck && (
        <div className={styles.deckForm}>
          <p className={styles.deckSummary}>{scannedDeck.summary}</p>
          {scannedDeck.problem && (
            <p className={styles.problem} role="status">
              {SCANNED_DECK_PROBLEM[scannedDeck.problem]}
            </p>
          )}
          <label className={styles.nameField}>
            <span>Deck name</span>
            <input
              className={styles.input}
              value={deckName}
              placeholder="Untitled deck"
              onChange={(event) => setNameDraft(event.target.value)}
            />
          </label>
        </div>
      )}

      <div className={styles.footer}>
        {deckScan ? (
          <button
            type="button"
            className={styles.primary}
            disabled={busy || batch.copies === 0 || Boolean(scannedDeck?.problem)}
            onClick={() => void build()}
          >
            {`Build deck with ${batch.copies} ${batch.copies === 1 ? 'card' : 'cards'}`}
          </button>
        ) : (
          <button
            type="button"
            className={styles.primary}
            disabled={busy || batch.copies === 0}
            onClick={() => void commit()}
          >
            {batch.kind === 'deck'
              ? `Add ${batch.copies} ${batch.copies === 1 ? 'card' : 'cards'} ${batch.missingOnly ? 'to deck’s box' : '& mark deck built'}`
              : `Add ${batch.copies} ${batch.copies === 1 ? 'card' : 'cards'} to collection`}
          </button>
        )}
        {confirming === 'deck' ? (
          <span className={styles.confirm}>
            Build these into a deck instead?
            <button
              type="button"
              className={styles.primary}
              onClick={() => {
                setConfirming(null);
                void convertToDeckScan(batch.id);
              }}
            >
              Make it a deck
            </button>
            <button type="button" className={styles.action} onClick={() => setConfirming(null)}>
              Cancel
            </button>
          </span>
        ) : confirming === null && batch.kind === 'scan' ? (
          <button
            type="button"
            className={styles.action}
            title="These cards are one built deck: build it instead of filing them"
            onClick={() => setConfirming('deck')}
          >
            It’s a deck
          </button>
        ) : null}
        {confirming === 'discard' ? (
          <span className={styles.confirm}>
            Discard this batch?
            <button
              type="button"
              className={styles.danger}
              onClick={() => void discardBatch(batch.id)}
            >
              Discard
            </button>
            <button type="button" className={styles.action} onClick={() => setConfirming(null)}>
              Keep
            </button>
          </span>
        ) : confirming === null ? (
          <button type="button" className={styles.action} onClick={() => setConfirming('discard')}>
            Discard batch
          </button>
        ) : null}
      </div>
    </section>
  );
}

const BADGE: Record<BatchWithLines['kind'], string> = {
  deck: 'Deck',
  scan: 'Scanned',
  deckScan: 'Scanned deck',
  manual: 'By hand',
};

const SCANNED_DECK_PROBLEM: Record<DeckContentsFailureReason, string> = {
  'missing-leader': 'No leader scanned yet: scan it to build the deck.',
  'missing-base': 'No base scanned yet: scan it to build the deck.',
  'too-many-leaders':
    'Too many leaders: a deck takes one, or two different ones for Twin Suns. Remove the extra.',
  'too-many-bases': 'More than one base: a deck takes one. Remove the extra.',
};

/** What a scanned deck adds up to so far, and why it cannot be built yet, if it cannot. */
function scannedDeckOf(lines: IntakeLine[], sets: Map<SetKey, LoadedSet>) {
  const rows = scannedDeckRows(lines, sets);
  const result = deckContentsFromRows(rows);
  const titled = (role: 'leader' | 'base') =>
    rows
      .filter((r) => r.role === role)
      .map((r) => (r.subtitle ? `${r.name}, ${r.subtitle}` : r.name));
  const leaders = titled('leader');
  const bases = titled('base');
  const main = rows.filter((r) => r.role === 'deck').reduce((sum, r) => sum + r.count, 0);
  const summary = [
    `${leaders.length > 1 ? 'Leaders' : 'Leader'}: ${leaders.join(' & ') || 'none yet'}`,
    `Base: ${bases.join(', ') || 'none yet'}`,
    `${main} in the main deck`,
  ].join(' · ');
  const leader = rows.find((r) => r.role === 'leader');
  const base = rows.find((r) => r.role === 'base');
  return {
    summary,
    problem: result.ok ? null : result.reason,
    suggestedName: leader ? (base ? `${leader.name} – ${base.name}` : leader.name) : '',
  };
}

type CardGroup = { setKey: SetKey; base: number; lines: IntakeLine[] };

/** One row per card, however many printings its copies are spread across. */
function groupByCard(lines: IntakeLine[]): CardGroup[] {
  const groups = new Map<string, CardGroup>();
  for (const line of lines) {
    const key = `${line.setKey}:${line.base}`;
    const group = groups.get(key) ?? {
      setKey: line.setKey,
      base: line.base,
      lines: [],
    };
    group.lines.push(line);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** Everything a card's row and its Fix sheet need: counts per printing, and the moves. */
function useCardModel(batchId: string, lines: IntakeLine[], set: LoadedSet | undefined) {
  const { setKey, base } = lines[0]!;
  const ref = { batchId, setKey, base };
  const card = set?.byNumber.get(base);
  const name = card?.Name ?? `#${base}`;
  const printings: Printing[] = set?.exactByBase.get(base) ?? [];
  const source = sourcePrinting(printings);
  const countOf = (num: string) => lines.find((l) => l.num === num)?.count ?? 0;
  const total = lines.reduce((sum, l) => sum + l.count, 0);
  const sourceCount = source ? countOf(source.num) : 0;

  // Printings come in hotkey order (N, F, H, HF, P, …), so the last one holding a copy is
  // the "highest" — the first to give one back.
  const highest = [...printings].reverse().find((p) => p.num !== source?.num && countOf(p.num) > 0);

  /**
   * Where a copy comes from when it is moved to `printing`: the source printing while it
   * has a copy, else the highest other printing that does. So a card already moved to
   * Hyperspace can go straight to Foil, without being sent back to Normal first.
   */
  function donorFor(printing: Printing): Printing | undefined {
    if (source && source.num !== printing.num && sourceCount > 0) return source;
    return [...printings].reverse().find((p) => p.num !== printing.num && countOf(p.num) > 0);
  }

  function allocate(printing: Printing, back: boolean) {
    if (!source) return;
    if (printing.num === source.num) {
      if (highest) void moveCopy(ref, highest, source);
      return;
    }
    if (back) {
      void moveCopy(ref, printing, source);
      return;
    }
    const donor = donorFor(printing);
    if (donor) void moveCopy(ref, donor, printing);
  }

  return {
    ref,
    setKey,
    base,
    card,
    name,
    printings,
    source,
    countOf,
    total,
    sourceCount,
    highest,
    donorFor,
    allocate,
    mixed: total !== sourceCount,
  };
}

type CardModel = ReturnType<typeof useCardModel>;

function CardRow({
  batchId,
  lines,
  set,
  previewBulk,
  qtyFirst,
}: {
  batchId: string;
  lines: IntakeLine[];
  set: LoadedSet | undefined;
  /** Scanned cards only: a deck's cards go into its box, never to bulk. */
  previewBulk: boolean;
  /** The count and its buttons between the card and its printings, rather than after. */
  qtyFirst: boolean;
}) {
  const model = useCardModel(batchId, lines, set);
  const { ref, setKey, base, card, name, printings, source, countOf, total, mixed } = model;
  const [fixing, setFixing] = useState(false);

  const printingsCell = (
    <td className={styles.wideOnly}>
      <PrintingButtons model={model} />
    </td>
  );
  const qtyCell = (
    <td className={styles.center}>
      <span className={styles.stepper}>
        <span className={styles.wideOnly}>
          <StepButton model={model} delta={-1} />
        </span>
        <span className={styles.qty}>{total}</span>
        <span className={styles.wideOnly}>
          <StepButton model={model} delta={1} />
        </span>
      </span>
    </td>
  );

  return (
    <tr data-mixed={mixed}>
      <td className={`${styles.resetCol} ${styles.wideOnly}`}>
        <ResetButton model={model} />
      </td>
      <td>
        <span className={styles.cardName}>{name}</span>
        {card?.Subtitle && <span className={styles.subtitle}>{card.Subtitle}</span>}
        <span className={styles.where}>
          {setKey} #{base}
          <span className={styles.narrowOnly}>
            {' · '}
            {printings
              .filter((p) => countOf(p.num) > 0)
              .map((p) => `${countOf(p.num)} ${exactShortLabel(p, printings)}`)
              .join(' · ')}
          </span>
        </span>
        {previewBulk && card && (
          <BulkNote
            lines={lines}
            quota={quotaForCard({ type: card.Type, maxCopies: card.MaxCopies })}
          />
        )}
      </td>
      {qtyFirst ? (
        <>
          {qtyCell}
          {printingsCell}
        </>
      ) : (
        <>
          {printingsCell}
          {qtyCell}
        </>
      )}
      <td className={styles.rowActions}>
        <button
          type="button"
          className={`${styles.fix} ${styles.narrowOnly}`}
          aria-label={`Fix ${name}`}
          onClick={() => setFixing(true)}
        >
          Fix
        </button>
        <button
          type="button"
          className={`${styles.remove} ${styles.wideOnly}`}
          aria-label={`Remove ${name} from the batch`}
          onClick={() => void removeCard(ref)}
        >
          ✕
        </button>
        {fixing && source && <FixCardDialog model={model} onClose={() => setFixing(false)} />}
      </td>
    </tr>
  );
}

/**
 * "To bulk: 1 Normal": the copies this card's pocket has no room for once the batch is
 * added. They are the weakest of what the pocket would hold, so they can be copies already
 * in the binder, bumped by a better printing.
 */
function BulkNote({ lines, quota }: { lines: IntakeLine[]; quota: number }) {
  const moved = useLiveQuery(() => bulkPreview(lines, quota), [lines]);
  const parts = VARIANTS.filter((v) => (moved?.[v] ?? 0) > 0).map(
    (v) => `${moved![v]} ${variantLabel(v)}`,
  );
  if (!parts.length) return null;
  return <span className={styles.toBulk}>To bulk: {parts.join(', ')}</span>;
}

function ResetButton({ model, wide = false }: { model: CardModel; wide?: boolean }) {
  const { ref, name, source, mixed } = model;
  return (
    <button
      type="button"
      className={wide ? styles.action : styles.reset}
      disabled={!mixed}
      aria-label={`Move every ${name} back to ${source ? variantLabel(source.variant) : 'its first printing'}`}
      title="Move them all back"
      onClick={() => source && void resetCard(ref, source)}
    >
      {wide ? `↺ All back to ${source ? variantLabel(source.variant) : 'Normal'}` : '↺'}
    </button>
  );
}

function StepButton({ model, delta }: { model: CardModel; delta: 1 | -1 }) {
  const { ref, name, source, total } = model;
  return (
    <button
      type="button"
      className={styles.step}
      disabled={delta < 0 && total <= 1}
      aria-label={delta < 0 ? `One fewer ${name}` : `One more ${name}`}
      onClick={() => source && void adjustCardCount(ref, source, delta)}
    >
      {delta < 0 ? '−' : '+'}
    </button>
  );
}

/** The allocation buttons: [count / printing], one per printing the card has. */
function PrintingButtons({ model, large = false }: { model: CardModel; large?: boolean }) {
  const { name, printings, source, countOf, highest, donorFor, allocate } = model;
  return (
    <span
      className={large ? `${styles.alloc} ${styles.allocLarge}` : styles.alloc}
      role="group"
      aria-label={`Printings of ${name}`}
    >
      {printings.map((printing) => {
        const count = countOf(printing.num);
        const isSource = printing.num === source?.num;
        const label = exactLabel(printing, printings);
        const donor = donorFor(printing);
        return (
          <button
            key={printing.num}
            type="button"
            className={styles.allocButton}
            data-count={count}
            data-source={isSource}
            aria-label={
              isSource
                ? `${label}: ${count}. Move one back`
                : `${label}: ${count}. Move one from ${donor ? exactLabel(donor, printings) : 'elsewhere'}`
            }
            title={
              isSource
                ? `${label} · ${printing.num} — click: move one back, highest printing first`
                : `${label} · ${printing.num} — click: one from ${donor ? exactLabel(donor, printings) : 'another printing'}; Shift-click or right-click: one back`
            }
            disabled={isSource ? !highest : !donor && count === 0}
            onClick={(event) => allocate(printing, event.shiftKey)}
            onContextMenu={(event) => {
              event.preventDefault();
              allocate(printing, true);
            }}
          >
            <span className={styles.allocCount}>{count || ''}</span>
            <span className={styles.allocLabel}>{exactShortLabel(printing, printings)}</span>
          </button>
        );
      })}
    </span>
  );
}

/**
 * Phones: one card's printings and count, in a sheet big enough to tap. A single copy —
 * the usual scan — just moves to whichever printing is tapped.
 */
function FixCardDialog({ model, onClose }: { model: CardModel; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const { ref, card, name, setKey, base, printings, countOf, total } = model;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const shown = [...printings].reverse().find((p) => countOf(p.num) > 0) ?? printings[0];
  const single = printings.find((p) => countOf(p.num) > 0);

  // Rendered at the page root, not inside its table row, so the row's layout can't leak in.
  return createPortal(
    <dialog
      ref={dialogRef}
      className={styles.sheet}
      onClose={onClose}
      aria-labelledby={`fix-${setKey}-${base}`}
    >
      <div className={styles.sheetHeader}>
        {shown && (
          <img
            className={styles.sheetArt}
            src={artUrl(setKey, artNumber(printings, shown))}
            alt=""
          />
        )}
        <div>
          <h2 id={`fix-${setKey}-${base}`} className={styles.sheetTitle}>
            {name}
          </h2>
          {card?.Subtitle && <span className={styles.subtitle}>{card.Subtitle}</span>}
          <span className={styles.where}>
            {setKey} #{shown?.num ?? base} · {shown ? exactLabel(shown, printings) : ''}
          </span>
        </div>
      </div>

      {total === 1 && single ? (
        <div className={styles.choiceGrid} role="radiogroup" aria-label={`Printing of ${name}`}>
          {printings.map((printing) => (
            <button
              key={printing.num}
              type="button"
              role="radio"
              aria-checked={printing.num === single.num}
              className={styles.choice}
              onClick={() => printing.num !== single.num && void moveCopy(ref, single, printing)}
            >
              {exactLabel(printing, printings)}
            </button>
          ))}
        </div>
      ) : (
        <>
          <p className={styles.note}>
            Tap a printing to move one copy onto it; tap {variantShortLabel(model.source!.variant)}{' '}
            to move one back.
          </p>
          <PrintingButtons model={model} large />
          <ResetButton model={model} wide />
        </>
      )}

      <div className={styles.sheetRow}>
        <span>Copies</span>
        <span className={styles.stepper}>
          <StepButton model={model} delta={-1} />
          <span className={styles.qty}>{total}</span>
          <StepButton model={model} delta={1} />
        </span>
      </div>

      <div className={styles.footer}>
        <button type="button" className={styles.primary} onClick={() => dialogRef.current?.close()}>
          Done
        </button>
        <button
          type="button"
          className={styles.danger}
          onClick={() => {
            dialogRef.current?.close();
            void removeCard(ref);
          }}
        >
          Remove from batch
        </button>
      </div>
    </dialog>,
    document.body,
  );
}
