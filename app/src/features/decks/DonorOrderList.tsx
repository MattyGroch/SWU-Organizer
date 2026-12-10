import { useState, type KeyboardEvent, type PointerEvent } from 'react';

import styles from './DonorOrderList.module.css';

type Donor = { id: string; name: string };

type Props = {
  donors: readonly Donor[];
  /** The decks' ids in their new order. */
  onReorder: (ids: string[]) => void;
};

/**
 * A ranked list you reorder by dragging a row's grip, by touch or mouse, or with the arrow
 * keys on the grip. Rank 1 is drawn on first.
 */
export function DonorOrderList({ donors, onReorder }: Props) {
  const [dragging, setDragging] = useState<string | null>(null);

  const move = (id: string, to: number) => {
    const ids = donors.map((donor) => donor.id);
    const from = ids.indexOf(id);
    if (from < 0 || to < 0 || to >= ids.length || to === from) return;
    ids.splice(to, 0, ...ids.splice(from, 1));
    onReorder(ids);
  };

  const onPointerMove = (event: PointerEvent, id: string) => {
    if (dragging !== id) return;
    const over = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>('[data-donor]')?.dataset.donor;
    if (over && over !== id)
      move(
        id,
        donors.findIndex((donor) => donor.id === over),
      );
  };

  const onKeyDown = (event: KeyboardEvent, id: string, index: number) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    move(id, index + (event.key === 'ArrowUp' ? -1 : 1));
  };

  return (
    <ol className={styles.list}>
      {donors.map((donor, index) => (
        <li
          key={donor.id}
          data-donor={donor.id}
          className={dragging === donor.id ? styles.dragging : styles.row}
        >
          <span className={styles.rank}>{index + 1}</span>
          <span className={styles.name}>{donor.name}</span>
          <button
            type="button"
            className={styles.grip}
            aria-label={`Reorder ${donor.name}, position ${index + 1} of ${donors.length}. Drag, or use the up and down arrow keys.`}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              setDragging(donor.id);
            }}
            onPointerMove={(event) => onPointerMove(event, donor.id)}
            onPointerUp={() => setDragging(null)}
            onPointerCancel={() => setDragging(null)}
            onKeyDown={(event) => onKeyDown(event, donor.id, index)}
          >
            ⠿
          </button>
        </li>
      ))}
    </ol>
  );
}
