import { Link } from '@tanstack/react-router';

import type { LoadedSet, Printing } from '~/domain/catalog';
import type { DeckHold } from '~/domain/deckBuild';
import {
  binderCount,
  boxCounts,
  pocketByNum,
  pocketCounts,
  sumVariants,
  type Homes,
  type OwnedCounts,
} from '~/domain/ownership';
import type { ActiveSelection } from '~/domain/types';

import { AspectIcons } from './AspectIcons';
import { RarityBadge } from './RarityBadge';
import styles from './SelectedCardPanel.module.css';
import { UniqueMark } from './UniqueMark';
import { VariantStrip } from './VariantStrip';

type Props = {
  set: LoadedSet;
  active: ActiveSelection | null;
  counts: OwnedCounts;
  /** What built decks hold of this card, by the home each copy returns to. */
  held: Homes;
  /** The built decks holding this card, most copies first. */
  decks: readonly DeckHold[];
  /** The card's binder playset. */
  quota: number;
  /** Absent when read-only (a share link): the counts show, with nothing to change them. */
  onAdjust?: (delta: number) => void;
  onAdjustPrinting?: (printing: Printing, delta: number) => void;
  /** Absent when read-only: which printings are kept out of decks shows, with no toggle. */
  onToggleKeepOut?: (printing: Printing, keepOut: boolean) => void;
  /** Absent when the decks aren't yours to open (a share link): their names show as text. */
  linkDecks?: boolean;
  /** The promo picture chosen for this card's binder pocket, if any. */
  promoArt?: string;
  onChoosePromoArt?: (num: string | undefined) => void;
  /** Deselects the card. Phones show a close button for it: they have no Escape key. */
  onClose?: () => void;
};

/**
 * Where the selected card lives: its binder location and its quantity controls.
 *
 * The legacy app put +/- inside each binder cell, which made every cell a cluster of
 * three nested interactive elements — unusable by keyboard and incompatible with the
 * grid pattern. Hoisting them here keeps the grid navigable and gives the controls a
 * stable position, so they do not move under the pointer as the selection changes.
 */
export function SelectedCardPanel({
  set,
  active,
  counts,
  held,
  decks,
  quota,
  onAdjust,
  onAdjustPrinting,
  onToggleKeepOut,
  promoArt,
  onChoosePromoArt,
  linkDecks = true,
  onClose,
}: Props) {
  // Nothing selected: render nothing, so no empty banner takes up space.
  if (!active) return null;

  const { card } = active;
  const pocket = pocketCounts(counts, held);
  const inBinder = binderCount(pocket.total, quota);
  const inBulk = sumVariants(boxCounts(counts, held));
  const inDecks = sumVariants(held.binder) + sumVariants(held.bulk);
  const printings = set.printingsByBase.get(card.Number) ?? [];
  // A card with several promo numbers shows each as its own printing, with its own count.
  const exact = set.exactByBase.get(card.Number) ?? [];
  const several = exact.some((p, i) => exact.findIndex((q) => q.variant === p.variant) !== i);
  const keptOut = new Set(counts.keepOutNums ?? []);
  // Deck copies come off allowed printings first, so a kept-out one keeps its place.
  const deckOrder = [...exact].sort(
    (a, b) => Number(keptOut.has(a.num)) - Number(keptOut.has(b.num)),
  );
  // The per-number split exists only when you hold a promo, or one variant under several
  // numbers (`indexOwnership` drops it otherwise). Without it every printing reads 0, so
  // count by variant instead, as a card with no promos does.
  const byNum =
    several && counts.binderByNum ? pocketByNum(counts, pocket.byVariant, deckOrder) : undefined;
  const owns = (p: Printing) =>
    (counts.byNum ? (counts.byNum[p.num] ?? 0) : (counts.byVariant[p.variant] ?? 0)) > 0;

  return (
    <div className={styles.panel}>
      <div className={styles.identity}>
        <AspectIcons className={styles.aspects} aspects={card.Aspects} />
        <div className={styles.names}>
          <h2 className={styles.name}>
            {card.Unique && <UniqueMark />}
            {card.Name}
          </h2>
          {card.Subtitle && <p className={styles.subtitle}>{card.Subtitle}</p>}
        </div>
        <RarityBadge className={styles.rarity} rarity={card.Rarity} title={card.Rarity}>
          <span className="visually-hidden">{card.Rarity}</span>
        </RarityBadge>
        {onClose && (
          <button
            type="button"
            className={styles.close}
            onClick={onClose}
            aria-label={`Close ${card.Name}`}
          >
            ✕
          </button>
        )}
      </div>

      <dl className={styles.location} aria-label="Binder location">
        <div className={styles.locationItem}>
          <dt>Page</dt>
          <dd>{active.page}</dd>
        </div>
        <div className={styles.locationItem}>
          <dt>Row</dt>
          <dd>{active.row}</dd>
        </div>
        <div className={styles.locationItem}>
          <dt>Column</dt>
          <dd>{active.column}</dd>
        </div>
        <div className={styles.locationItem}>
          <dt>Number</dt>
          <dd>{card.Number}</dd>
        </div>
      </dl>

      <div className={styles.side}>
        <div className={styles.quantity}>
          {onAdjust && (
            <button
              type="button"
              className={styles.qtyButton}
              onClick={() => onAdjust(-1)}
              disabled={pocket.total === 0}
              aria-label={`Remove one ${card.Name}`}
              title="Remove one — keyboard -"
            >
              −
            </button>
          )}

          <p className={styles.qtyValue} aria-live="polite">
            <span className={styles.qtyNumbers}>
              {inBinder}
              <span className={styles.qtyOf}>/{quota}</span>
            </span>
            <span className={styles.qtyCaption}>
              in binder
              {inBulk > 0 && ` · ${inBulk} in bulk`}
              {inDecks > 0 && ` · ${inDecks} in decks`}
            </span>
          </p>

          {onAdjust && (
            <button
              type="button"
              className={styles.qtyButton}
              onClick={() => onAdjust(1)}
              aria-label={`Add one ${card.Name}`}
              title="Add one — keyboard +"
            >
              +
            </button>
          )}
        </div>
        {decks.length > 0 && (
          <ul className={styles.deckList} aria-label="In decks">
            {decks.map((d) => (
              <li key={d.deckId}>
                {linkDecks ? (
                  <Link
                    to="/decks/$deckId"
                    params={{ deckId: d.deckId }}
                    className={styles.deckLink}
                  >
                    {d.name}
                  </Link>
                ) : (
                  d.name
                )}
                {d.binder + d.bulk > 1 && (
                  <span className={styles.deckCount}> ×{d.binder + d.bulk}</span>
                )}
                {d.bulk > 0 && (
                  <span className={styles.deckBulk}>
                    {' '}
                    ({d.binder === 0 ? 'from bulk' : `${d.bulk} from bulk`})
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <VariantStrip
        printings={several ? exact : printings}
        counts={pocket}
        byNum={byNum}
        cardName={card.Name}
        onAdjust={onAdjustPrinting}
        keptOut={keptOut}
        canKeepOut={owns}
        onToggleKeepOut={onToggleKeepOut}
        prices={set.prices}
        promoArt={promoArt}
        onChoosePromoArt={onChoosePromoArt}
      />
    </div>
  );
}
