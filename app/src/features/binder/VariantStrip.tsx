import { useState } from 'react';

import { promoArtOptions, shownArtNumber } from '~/domain/artSelection';
import {
  promoParts,
  variantHotkey,
  variantLabel,
  variantShortLabel,
  type Printing,
} from '~/domain/catalog';
import type { OwnedCounts } from '~/domain/ownership';
import { formatUsd } from '~/ui/format';

import styles from './VariantStrip.module.css';

type Props = {
  printings: readonly Printing[];
  /** What is in the binder pocket — bulk and deck copies are not counted here. */
  counts: OwnedCounts;
  /** In the pocket by exact number, for a card that holds several promos. Otherwise by variant. */
  byNum?: Readonly<Record<string, number>>;
  cardName: string;
  /** Absent when read-only: the counts show without the steppers. */
  onAdjust?: (printing: Printing, delta: number) => void;
  /** Printing numbers kept out of decks, shown on their chip even when read-only. */
  keptOut?: ReadonlySet<string>;
  /** Absent when read-only. Says whether a printing can be kept out (you own it). */
  canKeepOut?: (printing: Printing) => boolean;
  onToggleKeepOut?: (printing: Printing, keepOut: boolean) => void;
  /** Market price by printing number, for the tooltip of a multi-event promo. */
  prices?: ReadonlyMap<string, number>;
  /** The promo picture chosen for the binder pocket, if any. */
  promoArt?: string;
  /** Picks the promo picture; `undefined` is the default. Without it, no picker shows. */
  onChoosePromoArt?: (num: string | undefined) => void;
};

/**
 * Per-printing binder counts for the selected card, each with − and + and its digit hotkey.
 *
 * Only the printings this card actually has are shown — SOR units have no Prestige run,
 * and LAW/ASH/HMW list no plain Foil — so the strip doubles as the discoverable form of
 * the keyboard mapping. The explicit − matters on touch screens, where neither
 * Shift+digit nor a right-click exists.
 *
 * A card with a single printing (SOR's starter-deck Vader, #010) still gets its one-chip
 * strip: hiding it made that card look broken next to its neighbours.
 *
 * A Promo given out at several events (weekly play, Store Showdown, a gift box) is one
 * count, but its name steps through those pictures for the binder pocket: cosmetic only.
 */
export function VariantStrip({
  printings,
  counts,
  byNum,
  cardName,
  onAdjust,
  keptOut,
  canKeepOut,
  onToggleKeepOut,
  prices,
  promoArt,
  onChoosePromoArt,
}: Props) {
  /** Variants whose several numbers are showing one by one. */
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  if (printings.length === 0) return null;

  const ownedOf = (printing: Printing) =>
    byNum ? (byNum[printing.num] ?? 0) : (counts.byVariant[printing.variant] ?? 0);

  const chip = (printing: Printing) => {
    const owned = byNum ? (byNum[printing.num] ?? 0) : (counts.byVariant[printing.variant] ?? 0);
    const label = variantLabel(printing.variant);
    const digit = variantHotkey(printing.variant);
    const artOptions = onChoosePromoArt ? promoArtOptions(printing) : [];
    const artIndex = artOptions.indexOf(shownArtNumber(printing, promoArt));
    const shown = artOptions[artIndex];
    const shownSet = shown === undefined ? undefined : promoParts(shown)?.set;
    const shownPrice = shown === undefined ? undefined : prices?.get(shown);
    const badge = (
      <>
        <span className={styles.digit} aria-hidden="true">
          {digit}
        </span>
        <span className={styles.label}>{label}</span>
        <span className={styles.shortLabel} aria-hidden="true">
          {variantShortLabel(printing.variant)}
        </span>
        {artOptions.length > 1 && (
          <span className={styles.artIndex} aria-hidden="true">
            {artIndex + 1}/{artOptions.length}
            {shownSet && ` · ${shownSet}`}
          </span>
        )}
        <span className={styles.count} data-zero={owned === 0}>
          <span className="visually-hidden">, </span>
          {owned}
          <span className="visually-hidden"> in binder</span>
        </span>
      </>
    );

    return (
      <li
        key={printing.num}
        className={styles.item}
        data-owned={owned > 0}
        title={
          onAdjust
            ? `${label} · #${printing.num} · press ${digit} to add, Shift+${digit} to remove`
            : `${label} · #${printing.num}`
        }
      >
        {onAdjust && (
          <button
            type="button"
            className={styles.step}
            disabled={owned === 0}
            onClick={() => onAdjust(printing, -1)}
            aria-label={`Remove one ${label} ${cardName}. Keyboard Shift+${digit}.`}
          >
            −
          </button>
        )}
        {artOptions.length > 1 && onChoosePromoArt ? (
          <button
            type="button"
            className={`${styles.badge} ${styles.artButton}`}
            onClick={() => {
              const next = artOptions[(artIndex + 1) % artOptions.length];
              onChoosePromoArt(next === printing.num ? undefined : next);
            }}
            aria-label={`${label} art ${artIndex + 1} of ${artOptions.length} for ${cardName}, ${owned} in binder. Show the next promo art.`}
            title={`Showing ${artOptions[artIndex]}${
              shownPrice === undefined ? '' : ` (${formatUsd(shownPrice)})`
            } — click for the next promo art`}
          >
            {badge}
          </button>
        ) : (
          <span className={styles.badge}>{badge}</span>
        )}
        {keptOut?.has(printing.num) && !onToggleKeepOut && (
          <span className={styles.keepOut} title="Kept out of decks">
            No decks
          </span>
        )}
        {onToggleKeepOut && !printing.variant.includes('serialized') && (
          <button
            type="button"
            className={styles.keepOutToggle}
            aria-pressed={keptOut?.has(printing.num) ?? false}
            disabled={!(canKeepOut?.(printing) ?? true)}
            title="Never pull this printing into a deck. Copies already in a deck stay there."
            onClick={() => onToggleKeepOut(printing, !keptOut?.has(printing.num))}
          >
            {keptOut?.has(printing.num) ? 'Kept out of decks' : 'Keep out of decks'}
            <span className="visually-hidden">
              {' '}
              ({label} {printing.num})
            </span>
          </button>
        )}
        {onAdjust && (
          <button
            type="button"
            className={styles.step}
            onClick={() => onAdjust(printing, 1)}
            aria-label={`Add one ${label} ${cardName}, number ${printing.num}. ${owned} in binder. Keyboard ${digit}.`}
          >
            +
          </button>
        )}
      </li>
    );
  };

  // A variant a card holds under several numbers (its promos) is one badge, not a row of
  // them: tap it to see each number, with its own count and controls.
  const several = new Set(
    printings
      .filter((p, i) => printings.findIndex((q) => q.variant === p.variant) !== i)
      .map((p) => p.variant),
  );
  const shownGroups = new Set<string>();

  return (
    <ul className={styles.strip} aria-label={`Printings of ${cardName}`}>
      {printings.map((printing) => {
        if (!several.has(printing.variant)) return chip(printing);
        if (shownGroups.has(printing.variant)) return null;
        shownGroups.add(printing.variant);

        const members = printings.filter((p) => p.variant === printing.variant);
        const total = members.reduce((sum, p) => sum + ownedOf(p), 0);
        const open = expanded.has(printing.variant);
        const label = variantLabel(printing.variant);
        const keptOutNums = members.filter((p) => keptOut?.has(p.num)).map((p) => p.num);
        const summary = (
          <>
            <span className={styles.label}>{label}</span>
            <span className={styles.shortLabel} aria-hidden="true">
              {variantShortLabel(printing.variant)}
            </span>
            <span className={styles.groupCount}>×{members.length}</span>
            <span className={styles.count} data-zero={total === 0}>
              <span className="visually-hidden">, </span>
              {total}
              <span className="visually-hidden"> in binder</span>
            </span>
          </>
        );
        // Read-only there is nothing to change, and "You own" names the promos held, so the
        // badge just totals them. Changing a count or keep-out needs each number.
        const editable = Boolean(onAdjust || onToggleKeepOut || onChoosePromoArt);
        return (
          <li
            key={`group:${printing.variant}`}
            className={styles.group}
            data-owned={total > 0}
            data-open={open}
          >
            {editable ? (
              <button
                type="button"
                className={styles.groupButton}
                aria-expanded={open}
                aria-label={`${label}, ${members.length} versions, ${total} in binder. ${
                  open ? 'Hide' : 'Show'
                } each version.`}
                title={`${label}: ${members.map((p) => p.num).join(', ')}`}
                onClick={() =>
                  setExpanded((current) => {
                    const next = new Set(current);
                    if (!next.delete(printing.variant)) next.add(printing.variant);
                    return next;
                  })
                }
              >
                {summary}
              </button>
            ) : (
              <span
                className={styles.groupButton}
                title={`${label}: ${members.map((p) => p.num).join(', ')}`}
              >
                {summary}
              </span>
            )}
            {!editable && keptOutNums.length > 0 && (
              <span className={styles.keepOut} title="Kept out of decks">
                No decks: {keptOutNums.join(', ')}
              </span>
            )}
            {open && (
              <ul className={styles.nested} aria-label={`${label} versions of ${cardName}`}>
                {members.map(chip)}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}
