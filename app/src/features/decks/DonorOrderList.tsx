import { useState, type KeyboardEvent, type PointerEvent } from 'react';

import { Checkbox } from '~/ui/Checkbox';

import styles from './DonorOrderList.module.css';

type Donor = { id: string; name: string };

type Props = {
  donors: readonly Donor[];
  /** The decks' ids in their new order. */
  onReorder: (ids: string[]) => void;
  /** Decks marked "don't touch". */
  excluded: ReadonlySet<string>;
  onToggleExcluded: (id: string) => void;
};

/** The row being held: a faded copy follows the pointer while its slot waits in the list. */
type Held = {
  id: string;
  /** Where the copy's top-left sits, in viewport pixels. */
  x: number;
  y: number;
  /** Where inside the row it was grabbed, so it doesn't jump to the pointer. */
  dx: number;
  dy: number;
  width: number;
  height: number;
};

/**
 * A ranked list you reorder by picking a row up and dropping it anywhere: where it lands is
 * set by its height against the other rows. Mouse users grab the row; on touch the grip is
 * the handle, so a finger elsewhere still scrolls. The grip takes the arrow keys too.
 * Rank 1 is drawn on first.
 */
export function DonorOrderList({ donors, onReorder, excluded, onToggleExcluded }: Props) {
  const [held, setHeld] = useState<Held | null>(null);

  const move = (id: string, to: number) => {
    const ids = donors.map((donor) => donor.id);
    const from = ids.indexOf(id);
    if (from < 0 || to < 0 || to >= ids.length || to === from) return;
    ids.splice(to, 0, ...ids.splice(from, 1));
    onReorder(ids);
  };

  const onPointerDown = (event: PointerEvent<HTMLLIElement>, id: string) => {
    const target = event.target as HTMLElement;
    // The tick box is its own control, not a handle.
    if (target.closest('label')) return;
    const onGrip = target.closest('button') !== null;
    if (event.pointerType !== 'mouse' && !onGrip) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    event.currentTarget.setPointerCapture(event.pointerId);
    setHeld({
      id,
      x: rect.left,
      y: rect.top,
      dx: event.clientX - rect.left,
      dy: event.clientY - rect.top,
      width: rect.width,
      height: rect.height,
    });
  };

  const onPointerMove = (event: PointerEvent<HTMLLIElement>) => {
    if (!held) return;
    setHeld({ ...held, x: event.clientX - held.dx, y: event.clientY - held.dy });
    // The row lands after every other row whose middle is above the pointer.
    const rows = [
      ...event.currentTarget.parentElement!.querySelectorAll<HTMLElement>('[data-donor]'),
    ];
    const above = rows.filter((row) => {
      if (row.dataset.donor === held.id) return false;
      const box = row.getBoundingClientRect();
      return box.top + box.height / 2 < event.clientY;
    });
    move(held.id, above.length);
  };

  const onKeyDown = (event: KeyboardEvent, id: string, index: number) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    move(id, index + (event.key === 'ArrowUp' ? -1 : 1));
  };

  const heldIndex = held ? donors.findIndex((donor) => donor.id === held.id) : -1;
  const heldDonor = heldIndex >= 0 ? donors[heldIndex] : undefined;

  return (
    <>
      <ol className={styles.list}>
        {donors.map((donor, index) => (
          <li
            key={donor.id}
            data-donor={donor.id}
            className={[
              held?.id === donor.id ? styles.slot : styles.row,
              excluded.has(donor.id) && styles.excluded,
            ]
              .filter(Boolean)
              .join(' ')}
            onPointerDown={(event) => onPointerDown(event, donor.id)}
            onPointerMove={onPointerMove}
            onPointerUp={() => setHeld(null)}
            onPointerCancel={() => setHeld(null)}
          >
            <span className={styles.rank}>{index + 1}</span>
            <span className={styles.name}>{donor.name}</span>
            <label className={styles.exclude}>
              <Checkbox
                checked={excluded.has(donor.id)}
                onChange={() => onToggleExcluded(donor.id)}
              />
              <span>Don’t touch</span>
            </label>
            <button
              type="button"
              className={styles.grip}
              aria-label={`Reorder ${donor.name}, position ${index + 1} of ${donors.length}. Drag, or use the up and down arrow keys.`}
              onKeyDown={(event) => onKeyDown(event, donor.id, index)}
            >
              ⠿
            </button>
          </li>
        ))}
      </ol>
      {held && heldDonor && (
        <div
          className={styles.ghost}
          aria-hidden="true"
          style={{ left: held.x, top: held.y, width: held.width, height: held.height }}
        >
          <span className={styles.rank}>{heldIndex + 1}</span>
          <span className={styles.name}>{heldDonor.name}</span>
          <span className={styles.grip}>⠿</span>
        </div>
      )}
    </>
  );
}
