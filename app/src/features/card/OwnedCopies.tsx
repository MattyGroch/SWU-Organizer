import { variantLabel } from '~/domain/catalog';
import type { CardCopies } from '~/domain/ownedCopies';

import styles from './OwnedCopies.module.css';

/**
 * Quick Scan: how many of the card you own, and for each printing where its copies are,
 * including those out in decks.
 */
export function OwnedCopies({ copies }: { copies: CardCopies | undefined }) {
  if (!copies) return null;
  if (!copies.total) {
    return (
      <div className={styles.owned} role="status">
        <p className={styles.ownedTitle}>You don’t own this card yet</p>
      </div>
    );
  }
  return (
    <div className={styles.owned} role="status">
      <p className={styles.ownedTitle}>
        You own {copies.total} {copies.total === 1 ? 'copy' : 'copies'}
      </p>
      <ul className={styles.ownedList}>
        {copies.printings.map((p) => (
          <li key={`${p.setKey}:${p.num}`}>
            <span className={styles.ownedPrinting}>
              {p.count} × {p.setKey} #{p.num} · {variantLabel(p.variant)}
            </span>
            <span className={styles.muted}>
              {p.places.map((place) => `${place.count} ${place.label}`).join(' · ')}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
