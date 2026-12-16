import { useEffect, useRef, type ReactNode } from 'react';

import styles from './CardDetailDialog.module.css';

type Props = {
  /** Names the dialog for screen readers. */
  label: string;
  /** The card's picture, shown large beside the details. */
  artSrc?: string;
  /** Where else to go from this card. Absent when you are already there. */
  onGoToBinder?: () => void;
  onGoToList?: () => void;
  onClose: () => void;
  children: ReactNode;
};

/**
 * A card, opened over whatever page it was picked on: what it is, how many you own and
 * where, and a way on to its binder pocket or its row in the list. The page supplies the
 * body, so the same shell serves the Binder (editable when Edit is on), Quick Scan and search.
 */
export function CardDetailDialog({
  label,
  artSrc,
  onGoToBinder,
  onGoToList,
  onClose,
  children,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const closeThen = (go: () => void) => () => {
    dialogRef.current?.close();
    go();
  };

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-label={label}
      data-card-detail
      onClose={onClose}
      // A click on the backdrop lands on the dialog element itself.
      onClick={(event) => {
        if (event.target === event.currentTarget) dialogRef.current?.close();
      }}
    >
      <div className={styles.body}>
        {artSrc && <img className={styles.art} src={artSrc} alt="" />}
        <div className={styles.details}>{children}</div>
      </div>
      <div className={styles.actions}>
        {onGoToBinder && (
          <button type="button" className={styles.button} onClick={closeThen(onGoToBinder)}>
            Go to binder
          </button>
        )}
        {onGoToList && (
          <button type="button" className={styles.button} onClick={closeThen(onGoToList)}>
            Go to list
          </button>
        )}
        <button
          type="button"
          className={`${styles.button} ${styles.primary}`}
          onClick={() => dialogRef.current?.close()}
        >
          Close
        </button>
      </div>
    </dialog>
  );
}
