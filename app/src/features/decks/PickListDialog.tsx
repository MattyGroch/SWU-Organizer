import { useEffect, useMemo, useRef, useState } from 'react';

import { binderLayout } from '~/domain/binder';
import { VARIANTS, variantLabel } from '~/domain/catalog';
import {
  applyDeconstruct,
  cardKey,
  heldByHome,
  byDonorOrder,
  planConstruct,
  preconFills,
  preconReleases,
  type ConstructLine,
  type HomeLookup,
  type TakeFromDeck,
} from '~/domain/deckBuild';
import type { DeckCardRef } from '~/domain/deckContents';
import { formatMissingLine, type DeckLookupSet } from '~/domain/decklist';
import type { DeckLibrary, PreconLoan, SavedDeck } from '~/domain/decks';
import {
  addHomes,
  addVariants,
  NO_HOMES,
  pocketSpill,
  subtractVariants,
  sumVariants,
  type VariantCounts,
} from '~/domain/ownership';
import { buildPutBackList } from '~/domain/pickList';
import type { SetKey } from '~/domain/types';
import { Checkbox } from '~/ui/Checkbox';
import { useToast } from '~/ui/toastContext';

import { AspectIcons } from '../binder/AspectIcons';
import { DonorOrderList } from './DonorOrderList';
import styles from './PickListDialog.module.css';

type Props = {
  deck: SavedDeck;
  mode: 'construct' | 'deconstruct';
  library: DeckLibrary;
  lookup: Map<SetKey, DeckLookupSet>;
  setOrder: SetKey[];
  /** Everything owned, per home and printing. */
  homes: HomeLookup;
  quotaOf: (setKey: SetKey, base: number) => number;
  onClose: () => void;
  onConstruct: (pulls: DeckCardRef[], takes: TakeFromDeck[]) => void;
  /** Resolves to how many copies went to bulk because their pocket had filled up. */
  onDeconstruct: () => Promise<number>;
  /**
   * Deconstruct mode for an edited deck: only the copies leaving its box, and the library
   * once they have. Without it, the whole box goes back.
   */
  putBack?: { refs: DeckCardRef[]; loans?: PreconLoan[]; after: DeckLibrary };
};

type Named = { name: string; subtitle?: string; type?: string; aspects?: string[] };

/**
 * Walk-the-binder list for building a deck, completing a partly built one, or filing one
 * back.
 *
 * Construct pulls from the binder first, in binder order — set, then page, row, column —
 * so one pass front to back finds everything. Then the bulk box, for what the binder is
 * out of. Copies neither can supply but another built deck holds are offered card by
 * card: take it (that deck stays built, now missing the card) or leave it (this deck is
 * built missing it). Whatever you do not own at all becomes the purchase list.
 *
 * Deconstruct sends each copy back where it came from: the binder, or the bulk box.
 */
const DONOR_ORDER_KEY = 'swu.donorOrder';
const DONOR_EXCLUDED_KEY = 'swu.donorExcluded';

function loadDonorOrder(key = DONOR_ORDER_KEY): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function saveDonorOrder(ids: string[], key = DONOR_ORDER_KEY) {
  try {
    localStorage.setItem(key, JSON.stringify(ids));
  } catch {
    // Private mode or a full store: the order just won't be remembered.
  }
}

export function PickListDialog({
  deck,
  mode,
  library,
  lookup,
  setOrder,
  homes,
  quotaOf,
  onClose,
  onConstruct,
  onDeconstruct,
  putBack,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const showToast = useToast();
  const [includeSideboard, setIncludeSideboard] = useState(false);
  /** `${deckId}|${cardKey}` for every copy chosen to be taken from another deck. */
  const [taken, setTaken] = useState<Set<string>>(() => new Set());
  /** Pull from your other built decks before the binder. */
  const [preferDecks, setPreferDecks] = useState(false);
  /** In deck-first mode every deck offer counts as taken, except these. */
  const [declined, setDeclined] = useState<Set<string>>(() => new Set());
  /** Deck ids in the order other built decks are drawn on, first to last. */
  const [donorOrder, setDonorOrder] = useState<string[]>(() => loadDonorOrder());
  /** Decks marked "don't touch": never offered, whatever the mode. */
  const [donorExcluded, setDonorExcluded] = useState<Set<string>>(
    () => new Set(loadDonorOrder(DONOR_EXCLUDED_KEY)),
  );

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const card = (setKey: SetKey, baseNumber: number): Named => {
    const found = lookup.get(setKey)?.byNumber.get(baseNumber);
    return found
      ? { name: found.Name, subtitle: found.Subtitle, type: found.Type, aspects: found.Aspects }
      : { name: `#${baseNumber}` };
  };

  const plan = useMemo(
    () =>
      mode === 'construct'
        ? planConstruct(
            deck,
            library,
            homes,
            includeSideboard,
            preferDecks ? { declined } : undefined,
            { order: donorOrder, exclude: donorExcluded },
          )
        : [],
    [
      mode,
      deck,
      library,
      homes,
      includeSideboard,
      preferDecks,
      declined,
      donorOrder,
      donorExcluded,
    ],
  );

  /** Other built decks that can lend, in the order they are drawn on. */
  const donors = useMemo(
    () =>
      byDonorOrder(
        library.customDecks.filter(
          (other) => !other.precon && other.id !== deck.id && other.constructed,
        ),
        donorOrder,
      ),
    [library, deck.id, donorOrder],
  );

  const binderGroups = useMemo(() => groupInBinderOrder(plan, setOrder), [plan, setOrder]);
  const deckOffers = plan.flatMap((line) =>
    line.fromDecks.map((source) => ({
      line,
      source,
      id: `${source.deckId}|${cardKey(line.setKey, line.baseNumber)}`,
    })),
  );
  const unowned = plan.filter((line) => line.unowned > 0);
  const fromBulk = inCardOrder(
    plan
      .filter((line) => line.fromBulk > 0)
      .map((line) => ({ ...line, printings: line.bulkPrintings })),
    setOrder,
  );

  const pullCount = plan.reduce((sum, l) => sum + l.fromBinder, 0);
  const bulkCount = plan.reduce((sum, l) => sum + l.fromBulk, 0);
  // Deck-first mode takes every deck offer unless declined; precons are always opt-in.
  const isTaken = (offer: { id: string; source: { precon?: boolean } }) =>
    preferDecks && !offer.source.precon ? !declined.has(offer.id) : taken.has(offer.id);
  const takeCount = deckOffers.reduce((sum, o) => sum + (isTaken(o) ? o.source.available : 0), 0);
  const leftCount = deckOffers.reduce((sum, o) => sum + (isTaken(o) ? 0 : o.source.available), 0);
  const unownedCount = unowned.reduce((sum, l) => sum + l.unowned, 0);

  function close() {
    dialogRef.current?.close();
  }

  function flip(current: Set<string>, id: string) {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  }

  function toggleTake(offer: Offer) {
    if (preferDecks && !offer.source.precon) setDeclined((current) => flip(current, offer.id));
    else setTaken((current) => flip(current, offer.id));
  }

  function setAllTaken(offers: Offer[], on: boolean) {
    const ids = offers.map((offer) => offer.id);
    if (preferDecks && !offers[0]?.source.precon) {
      setDeclined((current) => {
        const next = new Set(current);
        for (const id of ids) {
          if (on) next.delete(id);
          else next.add(id);
        }
        return next;
      });
    } else {
      setTaken((current) => {
        const next = new Set(current);
        for (const id of ids) {
          if (on) next.add(id);
          else next.delete(id);
        }
        return next;
      });
    }
  }

  async function copyPurchaseList() {
    const text = unowned
      .map((line) => {
        return formatMissingLine(card(line.setKey, line.baseNumber), line.setKey, line.unowned);
      })
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      showToast({ tone: 'success', message: 'Purchase list copied.' });
    } catch {
      showToast({ tone: 'danger', message: 'Copy failed.' });
    }
  }

  function markBuilt() {
    // The binder first, then the bulk box — the same order the plan was made in.
    const pulls = plan
      .filter((line) => line.fromBinder + line.fromBulk > 0)
      .map((line) => ({
        setKey: line.setKey,
        baseNumber: line.baseNumber,
        count: line.fromBinder + line.fromBulk,
      }));
    const takes = deckOffers.filter(isTaken).map((offer) => ({
      deckId: offer.source.deckId,
      setKey: offer.line.setKey,
      baseNumber: offer.line.baseNumber,
      count: offer.source.available,
    }));
    onConstruct(pulls, takes);
    const missing = leftCount + unownedCount;
    showToast({
      tone: missing ? 'warning' : 'success',
      message: missing
        ? `“${deck.name}” built with ${missing} ${missing === 1 ? 'card' : 'cards'} missing.`
        : `“${deck.name}” built.`,
    });
    close();
  }

  async function markReturned() {
    close();
    try {
      const moved = await onDeconstruct();
      showToast({
        tone: 'success',
        message:
          (putBack ? `“${deck.name}” saved, cards put back.` : `“${deck.name}” put away.`) +
          (moved ? ` ${moved} ${moved === 1 ? 'copy' : 'copies'} went to the bulk box.` : ''),
      });
    } catch {
      showToast({
        tone: 'danger',
        message: putBack
          ? `“${deck.name}” could not be saved.`
          : `“${deck.name}” could not be put away.`,
      });
    }
  }

  const putAway = useMemo(() => {
    if (mode !== 'deconstruct') return null;
    const toBinder: DeckCardRef[] = [];
    const toBulk: PrintedLine[] = [];
    const after = putBack?.after ?? applyDeconstruct(library, deck.id);
    // Precons missing a card are rebuilt first: those copies go in them, not home.
    const intoPrecons = preconFills(library, after);
    const fill = (ref: DeckCardRef) =>
      intoPrecons
        .filter((f) => f.setKey === ref.setKey && f.baseNumber === ref.baseNumber)
        .reduce((homes, f) => addHomes(homes, f.homes), NO_HOMES);
    for (const ref of putBack?.refs ?? deck.pulledCards) {
      const into = fill(ref);
      const bulk = subtractVariants(ref.fromBulk ?? {}, into.bulk);
      const binder = sumVariants(
        subtractVariants(
          subtractVariants(ref.variants ?? { normal: ref.count }, ref.fromBulk ?? {}),
          into.binder,
        ),
      );
      if (binder > 0) toBinder.push({ ...ref, count: binder });
      if (sumVariants(bulk) > 0) toBulk.push({ ...ref, printings: bulk });
    }
    // Pockets that filled up while these were out keep only their best playset.
    const heldAfter = heldByHome(after);
    const overflow: PrintedLine[] = [];
    for (const ref of toBinder) {
      const key = cardKey(ref.setKey, ref.baseNumber);
      const printings = pocketSpill(
        homes(ref.setKey, ref.baseNumber),
        heldAfter.get(key)?.binder ?? {},
        quotaOf(ref.setKey, ref.baseNumber),
      );
      if (sumVariants(printings) > 0) overflow.push({ ...ref, printings });
    }
    // Borrowed from a precon: they return to that precon's box, not to the binder.
    const loans = (putBack ? (putBack.loans ?? []) : (deck.borrowed ?? [])).map((loan) => ({
      ...loan,
      precon: library.customDecks.find((d) => d.precon === loan.preconKey)?.name ?? loan.preconKey,
    }));
    // A precon refilled from the binder holds one too many once its card is back.
    const releases = inCardOrder(
      preconReleases(library, after).map((release) => ({
        ...release,
        printings: addVariants(release.homes.binder, release.homes.bulk),
        precon:
          library.customDecks.find((d) => d.precon === release.preconKey)?.name ??
          release.preconKey,
      })),
      setOrder,
    );
    const fills = inCardOrder(
      intoPrecons.map((f) => ({
        ...f,
        printings: addVariants(f.homes.binder, f.homes.bulk),
        precon: library.customDecks.find((d) => d.precon === f.preconKey)?.name ?? f.preconKey,
      })),
      setOrder,
    );
    return {
      binder: buildPutBackList(toBinder, lookup, setOrder),
      binderCount: toBinder.reduce((sum, ref) => sum + ref.count, 0),
      bulk: inCardOrder(toBulk, setOrder),
      overflow: inCardOrder(overflow, setOrder),
      loans,
      releases,
      fills,
    };
  }, [mode, deck, library, homes, quotaOf, lookup, setOrder, putBack]);

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      onClose={onClose}
      aria-labelledby="pick-list-title"
    >
      <div className={styles.header}>
        <h2 id="pick-list-title" className={styles.title}>
          {mode === 'deconstruct'
            ? putBack
              ? 'Put back'
              : 'Deconstruct'
            : deck.constructed
              ? 'Complete'
              : 'Construct'}
          : {deck.name}
        </h2>
        <button type="button" className={styles.secondary} onClick={close}>
          Close
        </button>
      </div>

      {mode === 'deconstruct' && putAway ? (
        <div className={styles.body}>
          <p className={styles.lead}>
            {putBack
              ? 'The edited list no longer holds these. Take them out of the deck box and put each one back in its slot, front to back through your binders.'
              : 'Flip through your binders front to back and put each card below back in its slot.'}
          </p>
          <p className={styles.totals}>
            <strong>{putAway.binderCount}</strong> to the binder
            {putAway.bulk.length > 0 && (
              <>
                {' · '}
                <strong>{sumLines(putAway.bulk)}</strong> to the bulk box
              </>
            )}
          </p>
          {putAway.binder.map((group) => (
            <BinderTable
              key={group.setKey}
              setKey={group.setKey}
              verb="Put back"
              items={group.items.map((item) => ({
                ...item,
                ...card(item.setKey, item.baseNumber),
              }))}
            />
          ))}
          {putAway.overflow.length > 0 && (
            <PrintedList
              id="overflow-title"
              title="Pockets that filled up meanwhile"
              note="These pockets got new copies while the deck was out. Once the cards above are back, take these out for the bulk box."
              lines={putAway.overflow}
              card={card}
            />
          )}
          {putAway.bulk.length > 0 && (
            <PrintedList
              id="to-bulk-title"
              title="Back to the bulk box"
              note="These came from the bulk box, so that is where they go."
              lines={putAway.bulk}
              card={card}
            />
          )}
          {putAway.fills.length > 0 && (
            <section className={styles.group} aria-labelledby="into-precons-title">
              <h3 id="into-precons-title" className={styles.groupTitle}>
                Into precons first
              </h3>
              <p className={styles.muted}>
                These precons are missing these cards, so they are rebuilt before anything goes back
                to the binder or bulk box.
              </p>
              <ul className={styles.plain}>
                {putAway.fills.map((fill) => {
                  const { name, subtitle, aspects } = card(fill.setKey, fill.baseNumber);
                  return (
                    <li key={`${fill.preconKey}:${cardKey(fill.setKey, fill.baseNumber)}`}>
                      {sumVariants(fill.printings)}×{' '}
                      <AspectIcons className={styles.aspects} aspects={aspects} /> {name}
                      {subtitle ? ` - ${subtitle}` : ''} ({fill.setKey}) — into{' '}
                      <strong>{fill.precon}</strong>, {printingsLabel(fill.printings)}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          {putAway.releases.length > 0 && (
            <section className={styles.group} aria-labelledby="out-of-precons-title">
              <h3 id="out-of-precons-title" className={styles.groupTitle}>
                Out of precons
              </h3>
              <p className={styles.muted}>
                You filled these precons from your binder while a card was lent out. Now that it is
                back, take the extra copy out and put it back where it came from.
              </p>
              <ul className={styles.plain}>
                {putAway.releases.map((release) => {
                  const { name, subtitle, aspects } = card(release.setKey, release.baseNumber);
                  return (
                    <li key={`${release.preconKey}:${cardKey(release.setKey, release.baseNumber)}`}>
                      {sumVariants(release.printings)}×{' '}
                      <AspectIcons className={styles.aspects} aspects={aspects} /> {name}
                      {subtitle ? ` - ${subtitle}` : ''} ({release.setKey}) — out of{' '}
                      <strong>{release.precon}</strong>, {printingsLabel(release.printings)}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          {putAway.loans.length > 0 && (
            <section className={styles.group} aria-labelledby="to-precons-title">
              <h3 id="to-precons-title" className={styles.groupTitle}>
                Back to their precons
              </h3>
              <p className={styles.muted}>
                These came from precons, so each goes back in its own deck box.
              </p>
              <ul className={styles.plain}>
                {putAway.loans.map((loan) => {
                  const { name, subtitle, aspects } = card(loan.setKey, loan.baseNumber);
                  return (
                    <li key={`${loan.preconKey}:${cardKey(loan.setKey, loan.baseNumber)}`}>
                      {loan.count}× <AspectIcons className={styles.aspects} aspects={aspects} />{' '}
                      {name}
                      {subtitle ? ` - ${subtitle}` : ''} ({loan.setKey}) — into{' '}
                      <strong>{loan.precon}</strong>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          <div className={styles.buttons}>
            <button type="button" className={styles.primary} onClick={() => void markReturned()}>
              {putBack ? 'Save and mark as put back' : 'Mark as put away'}
            </button>
          </div>
        </div>
      ) : (
        <div className={styles.body}>
          <p className={styles.lead}>
            Flip through your binders front to back and pull each card below, in order.
          </p>

          <label className={styles.checkbox}>
            <Checkbox
              checked={includeSideboard}
              onChange={(event) => setIncludeSideboard(event.target.checked)}
            />
            <span>Include sideboard</span>
          </label>

          <label className={styles.checkbox}>
            <Checkbox
              checked={preferDecks}
              onChange={(event) => setPreferDecks(event.target.checked)}
            />
            <span>Take from other built decks before the binder</span>
          </label>

          {donors.length > 0 && (
            <div className={styles.donorOrder}>
              <p className={styles.donorHint}>
                Your other built decks
                {preferDecks && donors.length > 1 && ', pulled from in this order'}. Tick “Don’t
                touch” to keep one out of this build.
              </p>
              <DonorOrderList
                donors={donors}
                excluded={donorExcluded}
                onReorder={(ids) => {
                  setDonorOrder(ids);
                  saveDonorOrder(ids);
                }}
                onToggleExcluded={(id) => {
                  const next = new Set(donorExcluded);
                  if (!next.delete(id)) next.add(id);
                  setDonorExcluded(next);
                  saveDonorOrder([...next], DONOR_EXCLUDED_KEY);
                }}
              />
            </div>
          )}

          <p className={styles.totals}>
            <strong>{pullCount}</strong> from the binder
            {bulkCount > 0 && (
              <>
                {' · '}
                <strong>{bulkCount}</strong> from the bulk box
              </>
            )}
            {deckOffers.length > 0 && (
              <>
                {' · '}
                <strong>{takeCount}</strong> taken from other decks
              </>
            )}
            {leftCount + unownedCount > 0 && (
              <span className={styles.short}>
                {' · '}will be missing {leftCount + unownedCount}
              </span>
            )}
          </p>

          {plan.length === 0 && <p className={styles.muted}>This deck already has everything.</p>}

          {binderGroups.map((group) => (
            <BinderTable
              key={group.setKey}
              setKey={group.setKey}
              verb="Pull"
              items={group.items.map((item) => ({
                ...item,
                ...card(item.setKey, item.baseNumber),
              }))}
            />
          ))}

          {fromBulk.length > 0 && (
            <PrintedList
              id="from-bulk-title"
              title="From the bulk box"
              note="The binder is out of these. Dig these printings out of the bulk box."
              lines={fromBulk}
              card={card}
            />
          )}

          <OfferList
            id="from-decks-title"
            title="In other built decks"
            note={
              preferDecks
                ? 'Taken from these before the binder. That deck stays built, flagged as missing the card. Untick one and the binder covers it instead.'
                : 'The binder and bulk box are out of these. Take them and that deck stays built, flagged as missing the card — or leave them, and this deck is built without it.'
            }
            offers={deckOffers.filter((offer) => !offer.source.precon)}
            isTaken={isTaken}
            onToggle={toggleTake}
            onToggleAll={setAllTaken}
            card={card}
          />

          <OfferList
            id="from-precons-title"
            title="In your precons"
            note="Only a precon has these. Take one and that precon is marked as missing the card; it goes back when this deck is put away or no longer lists it. Leave them, and this deck is built without it."
            offers={deckOffers.filter((offer) => offer.source.precon)}
            isTaken={isTaken}
            onToggle={toggleTake}
            onToggleAll={setAllTaken}
            card={card}
          />

          {unowned.length > 0 && (
            <section className={styles.group} aria-labelledby="purchase-title">
              <h3 id="purchase-title" className={styles.groupTitle}>
                Not owned — purchase list
              </h3>
              <ul className={styles.plain}>
                {unowned.map((line) => {
                  const { name, subtitle, aspects } = card(line.setKey, line.baseNumber);
                  return (
                    <li key={cardKey(line.setKey, line.baseNumber)}>
                      {line.unowned}× <AspectIcons className={styles.aspects} aspects={aspects} />{' '}
                      {name}
                      {subtitle ? ` - ${subtitle}` : ''} ({line.setKey})
                    </li>
                  );
                })}
              </ul>
              <div>
                <button
                  type="button"
                  className={styles.secondary}
                  onClick={() => void copyPurchaseList()}
                >
                  Copy purchase list
                </button>
              </div>
            </section>
          )}

          <div className={styles.buttons}>
            <button
              type="button"
              className={styles.primary}
              onClick={markBuilt}
              disabled={plan.length === 0}
            >
              {leftCount + unownedCount > 0 ? 'Mark as built, cards missing' : 'Mark as built'}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}

type Offer = {
  line: ConstructLine;
  source: ConstructLine['fromDecks'][number];
  id: string;
};

function OfferList({
  id,
  title,
  note,
  offers,
  isTaken,
  onToggle,
  onToggleAll,
  card,
}: {
  id: string;
  title: string;
  note: string;
  offers: Offer[];
  isTaken: (offer: Offer) => boolean;
  onToggle: (offer: Offer) => void;
  onToggleAll: (offers: Offer[], on: boolean) => void;
  card: (setKey: SetKey, baseNumber: number) => Named;
}) {
  if (offers.length === 0) return null;
  return (
    <section className={styles.group} aria-labelledby={id}>
      <h3 id={id} className={styles.groupTitle}>
        {title}
      </h3>
      <p className={styles.muted}>{note}</p>
      <label className={styles.checkbox}>
        <Checkbox
          checked={offers.every(isTaken)}
          onChange={(event) => onToggleAll(offers, event.target.checked)}
        />
        <span>Take all</span>
      </label>
      <ul className={styles.offers}>
        {offers.map((offer) => {
          const { name, subtitle, aspects } = card(offer.line.setKey, offer.line.baseNumber);
          return (
            <li key={offer.id}>
              <label className={styles.checkbox}>
                <Checkbox checked={isTaken(offer)} onChange={() => onToggle(offer)} />
                <span>
                  Take <strong>{offer.source.available}×</strong>{' '}
                  <AspectIcons className={styles.aspects} aspects={aspects} /> {name}
                  {subtitle ? ` - ${subtitle}` : ''} ({offer.line.setKey}) from{' '}
                  <strong>{offer.source.deckName}</strong>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

type BinderItem = Named & {
  setKey: SetKey;
  baseNumber: number;
  count: number;
  page: number;
  row: number;
  column: number;
};

function groupInBinderOrder(plan: ConstructLine[], setOrder: SetKey[]) {
  const bySet = new Map<SetKey, Array<Omit<BinderItem, keyof Named>>>();
  for (const line of plan) {
    if (line.fromBinder <= 0) continue;
    const list = bySet.get(line.setKey) ?? [];
    list.push({
      setKey: line.setKey,
      baseNumber: line.baseNumber,
      count: line.fromBinder,
      ...binderLayout(line.baseNumber),
    });
    bySet.set(line.setKey, list);
  }
  for (const list of bySet.values()) {
    list.sort((a, b) => a.page - b.page || a.row - b.row || a.column - b.column);
  }
  return setOrder
    .filter((k) => bySet.has(k))
    .map((setKey) => ({ setKey, items: bySet.get(setKey)! }));
}

function BinderTable({
  setKey,
  verb,
  items,
}: {
  setKey: SetKey;
  verb: string;
  items: BinderItem[];
}) {
  return (
    <section className={styles.group}>
      <h3 className={styles.groupTitle}>{setKey}</h3>
      <div className={styles.tableWrap}>
        <table className={styles.table} aria-label={`${setKey} — ${verb.toLowerCase()}`}>
          <thead>
            <tr>
              <th scope="col" className={styles.numeric}>
                Page
              </th>
              <th scope="col" className={styles.numeric}>
                Row
              </th>
              <th scope="col" className={styles.numeric}>
                Col
              </th>
              <th scope="col" className={styles.aspectCol}>
                Aspect
              </th>
              <th scope="col">Card</th>
              <th scope="col" className={styles.numeric}>
                {verb}
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={cardKey(item.setKey, item.baseNumber)}>
                <td className={styles.numeric}>{item.page}</td>
                <td className={styles.numeric}>{item.row}</td>
                <td className={styles.numeric}>{item.column}</td>
                <td className={styles.aspectCol}>
                  <AspectIcons aspects={item.aspects} />
                </td>
                <td>
                  {item.name}
                  {item.subtitle && <span className={styles.subtitle}>{item.subtitle}</span>}
                </td>
                <td className={styles.numeric}>{item.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** A card and the printings to move, for the lists outside the binder walk. */
type PrintedLine = { setKey: SetKey; baseNumber: number; printings: VariantCounts };

/** The bulk box is unsorted, so these lists just go by set, then card number. */
function inCardOrder<T extends { setKey: SetKey; baseNumber: number }>(
  lines: T[],
  setOrder: SetKey[],
): T[] {
  const rank = (setKey: SetKey) => {
    const i = setOrder.indexOf(setKey);
    return i < 0 ? setOrder.length : i;
  };
  return [...lines].sort((a, b) => rank(a.setKey) - rank(b.setKey) || a.baseNumber - b.baseNumber);
}

function sumLines(lines: PrintedLine[]): number {
  return lines.reduce((sum, line) => sum + sumVariants(line.printings), 0);
}

function printingsLabel(printings: VariantCounts): string {
  return VARIANTS.filter((v) => (printings[v] ?? 0) > 0)
    .map((v) => `${printings[v]} ${variantLabel(v)}`)
    .join(', ');
}

function PrintedList({
  id,
  title,
  note,
  lines,
  card,
}: {
  id: string;
  title: string;
  note: string;
  lines: PrintedLine[];
  card: (setKey: SetKey, baseNumber: number) => Named;
}) {
  return (
    <section className={styles.group} aria-labelledby={id}>
      <h3 id={id} className={styles.groupTitle}>
        {title}
      </h3>
      <p className={styles.muted}>{note}</p>
      <ul className={styles.plain}>
        {lines.map((line) => {
          const { name, subtitle, aspects } = card(line.setKey, line.baseNumber);
          return (
            <li key={cardKey(line.setKey, line.baseNumber)}>
              {sumVariants(line.printings)}×{' '}
              <AspectIcons className={styles.aspects} aspects={aspects} /> {name}
              {subtitle ? ` - ${subtitle}` : ''} ({line.setKey} #{line.baseNumber}) —{' '}
              {printingsLabel(line.printings)}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
