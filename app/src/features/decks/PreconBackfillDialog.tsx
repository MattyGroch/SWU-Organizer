import { useEffect, useRef } from 'react';

import type { PreconBackfill } from '~/domain/preconLedger';

import styles from './PreconBackfillDialog.module.css';

type Props = {
  plan: PreconBackfill;
  /** Owned precons ticked more than once; they are left as they are. */
  tickedTwice: string[];
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
};

const cards = (n: number) => `${n} ${n === 1 ? 'card' : 'cards'}`;

/**
 * The preview for the one-time move of owned precons into the inventory. It says what will
 * be added before anything is written.
 */
export function PreconBackfillDialog({ plan, tickedTwice, busy, onConfirm, onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const total = plan.ownedAdds.reduce((n, add) => n + add.count, 0);
  const lent = plan.precons.reduce((n, p) => n + p.lent, 0);
  const blocked = plan.unresolved.length > 0;

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      onClose={onClose}
      aria-labelledby="precon-backfill-title"
    >
      <div className={styles.body}>
        <h2 id="precon-backfill-title" className={styles.title}>
          Add your precon cards to the inventory
        </h2>
        <p>
          Your precons are counted in Stats, but their cards were never in your inventory. This adds
          each precon&apos;s whole list as Normal copies, under each card&apos;s first printing,
          with the precon&apos;s deck as their home. Cards you have already lent to other decks stay
          in those decks and are counted once. A restore point is saved first.
        </p>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Precon</th>
              <th scope="col">Cards</th>
              <th scope="col">Lent to other decks</th>
            </tr>
          </thead>
          <tbody>
            {plan.precons.map((p) => (
              <tr key={p.key}>
                <th scope="row">{p.label}</th>
                <td>{p.cards}</td>
                <td>{p.lent || '—'}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Total</th>
              <td>{total}</td>
              <td>{lent || '—'}</td>
            </tr>
          </tfoot>
        </table>
        {tickedTwice.length > 0 && (
          <p className={styles.note}>
            Left as they are, because they are marked owned more than once: {tickedTwice.join(', ')}
            .
          </p>
        )}
        {blocked && (
          <p role="alert" className={styles.warn}>
            {cards(plan.unresolved.length)} can&apos;t be placed yet ({plan.unresolved[0]}). Nothing
            can be added until they are in the catalog.
          </p>
        )}
        <div className={styles.actions}>
          <button type="button" className={styles.secondary} onClick={onClose} disabled={busy}>
            Not now
          </button>
          <button
            type="button"
            className={styles.primary}
            onClick={onConfirm}
            disabled={busy || blocked || plan.precons.length === 0}
          >
            Add {cards(total)} to my inventory
          </button>
        </div>
      </div>
    </dialog>
  );
}
