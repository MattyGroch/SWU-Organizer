import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

import { artUrl, exactArtNumber, exactLabel, type Printing } from '~/domain/catalog';
import type { SetKey } from '~/domain/types';

import styles from './PromoPickDialog.module.css';

type Props = {
  name: string;
  setKey: SetKey;
  /** The card's promo versions, in the order to show them. */
  options: readonly Printing[];
  /** All the card's exact printings: what labels and pictures are worked out against. */
  printings: readonly Printing[];
  landscape: boolean;
  onPick: (printing: Printing) => void;
  onRescan: () => void;
  onClose: () => void;
};

/**
 * Which promo is this? Versions of one card can have entirely different art, or differ only
 * by a small badge, and the scanner records them alike, so the person picks by picture.
 */
export function PromoPickDialog({
  name,
  setKey,
  options,
  printings,
  landscape,
  onPick,
  onRescan,
  onClose,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  return createPortal(
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby="promo-pick-title"
      onClose={onClose}
    >
      <h2 id="promo-pick-title" className={styles.title}>
        Which {name} is this?
      </h2>
      <p className={styles.lead}>Compare the art, badge and set code with the card in your hand.</p>
      <ul className={styles.tiles}>
        {options.map((option) => (
          <li key={option.num}>
            <button type="button" className={styles.tile} onClick={() => onPick(option)}>
              <img
                className={`${styles.art} ${landscape ? styles.landscape : ''}`}
                src={artUrl(setKey, exactArtNumber(printings, option))}
                alt=""
              />
              <span>{exactLabel(option, printings)}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className={styles.actions}>
        <button type="button" className={styles.button} onClick={onRescan}>
          Rescan
        </button>
        <button type="button" className={styles.button} onClick={() => dialogRef.current?.close()}>
          Not now
        </button>
      </div>
    </dialog>,
    document.body,
  );
}
