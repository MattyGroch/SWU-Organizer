import { useEffect, useMemo, useRef } from 'react';

import { variantLabel } from '~/domain/catalog';
import type { DeckLookupSet } from '~/domain/decklist';
import { deckPrintings, type PrintingEntry } from '~/domain/deckPrintings';
import type { SavedDeck } from '~/domain/decks';
import type { SetKey } from '~/domain/types';

import { AspectIcons } from '../binder/AspectIcons';
import { accentText, setAccent } from '../binder/setAccent';

import styles from './DeckPrintingsDialog.module.css';

type Props = {
  deck: SavedDeck;
  lookup: Map<SetKey, DeckLookupSet>;
  onClose: () => void;
};

const entryLabel = (entry: PrintingEntry) =>
  `${entry.count}× ${variantLabel(entry.variant)}` +
  (entry.fromBulk > 0 ? ` (${entry.fromBulk} from bulk)` : '');

/** Read-only: which printing of each card the deck's box holds. */
export function DeckPrintingsDialog({ deck, lookup, onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const { rows, totals, unrecorded } = useMemo(() => deckPrintings(deck), [deck]);
  /** Rows grouped by set in catalog order, each set's cards in card-number order. */
  const groups = useMemo(() => {
    const order = [...lookup.keys()];
    const rank = (key: SetKey) => {
      const at = order.indexOf(key);
      return at < 0 ? order.length : at;
    };
    const bySet = new Map<SetKey, typeof rows>();
    for (const row of rows) bySet.set(row.setKey, [...(bySet.get(row.setKey) ?? []), row]);
    return [...bySet]
      .sort(([a], [b]) => rank(a) - rank(b))
      .map(([setKey, list]) => ({
        setKey,
        rows: [...list].sort((a, b) => a.baseNumber - b.baseNumber),
      }));
  }, [rows, lookup]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      onClose={onClose}
      aria-labelledby="deck-printings-title"
    >
      <div className={styles.header}>
        <h2 id="deck-printings-title" className={styles.title}>
          Printings in “{deck.name}”
        </h2>
        <button type="button" className={styles.close} onClick={() => dialogRef.current?.close()}>
          Close
        </button>
      </div>

      <div className={styles.body}>
        <p className={styles.summary}>
          {totals.length > 0 ? totals.map(entryLabel).join(' · ') : 'No printings recorded.'}
          {unrecorded > 0 && ` · ${unrecorded} with no recorded printing`}
        </p>
        <p className={styles.note}>
          Shows the kind of printing (Hyperspace, Foil, …), not the exact card number. To swap one,
          use “bling potential” on the deck.
        </p>
        {groups.map((group) => {
          const accent = setAccent(group.setKey);
          return (
            <section key={group.setKey} className={styles.group}>
              <h3
                className={styles.setHeading}
                style={accent ? { background: accent, color: accentText(accent) } : undefined}
              >
                {group.setKey}
              </h3>
              <ul className={styles.list}>
                {group.rows.map((row) => {
                  const card = lookup.get(row.setKey)?.byNumber.get(row.baseNumber);
                  return (
                    <li key={row.baseNumber} className={styles.row}>
                      <span className={styles.name}>
                        <AspectIcons aspects={card?.Aspects} className={styles.aspects} />
                        {card?.Name ?? `#${row.baseNumber}`}
                        {card?.Type && <span className={styles.type}>{card.Type}</span>}
                      </span>
                      <span className={styles.printings}>
                        {[
                          ...row.printings.map(entryLabel),
                          ...(row.unrecorded > 0 ? [`${row.unrecorded}× not recorded`] : []),
                        ].join(', ')}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
    </dialog>
  );
}
