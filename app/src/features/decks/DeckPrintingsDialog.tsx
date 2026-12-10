import { useEffect, useMemo, useRef } from 'react';

import { variantLabel } from '~/domain/catalog';
import type { DeckLookupSet } from '~/domain/decklist';
import { deckPrintings, type PrintingEntry } from '~/domain/deckPrintings';
import type { SavedDeck } from '~/domain/decks';
import type { SetKey } from '~/domain/types';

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
        <ul className={styles.list}>
          {rows.map((row) => (
            <li key={`${row.setKey}:${row.baseNumber}`} className={styles.row}>
              <span className={styles.name}>
                {lookup.get(row.setKey)?.byNumber.get(row.baseNumber)?.Name ??
                  `${row.setKey} #${row.baseNumber}`}
              </span>
              <span className={styles.printings}>
                {[
                  ...row.printings.map(entryLabel),
                  ...(row.unrecorded > 0 ? [`${row.unrecorded}× not recorded`] : []),
                ].join(', ')}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </dialog>
  );
}
