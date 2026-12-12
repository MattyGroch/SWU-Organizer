import { useQueries, useQuery } from '@tanstack/react-query';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useRef, useState } from 'react';

import { manifestQuery, setQuery } from '~/data/catalog';
import { db } from '~/data/db';
import {
  deleteRestorePoint,
  listRestorePoints,
  restorePoint,
  takeRestorePoint,
  undoRestore,
  type RestorePoint,
} from '~/data/restorePoints';
import type { LoadedSet } from '~/domain/catalog';
import {
  diffDecks,
  diffInventory,
  type PointKind,
  type PrintingChange,
} from '~/domain/restorePoints';
import type { SetKey } from '~/domain/types';
import { useToast } from '~/ui/toastContext';

import styles from './RestorePointsDialog.module.css';

const KIND_LABEL: Record<PointKind, string> = {
  manual: 'Saved by you',
  auto: 'Automatic',
  daily: 'Daily',
  'before-restore': 'Before a restore',
};

const when = (at: number) =>
  new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Restore points: pick one, see what restoring would change, and put it back. */
export function RestorePointsDialog({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const showToast = useToast();
  const points = useLiveQuery(() => listRestorePoints(), []);
  const [openId, setOpenId] = useState<string | null>(null);
  const [areas, setAreas] = useState({ inventory: true, decks: true });
  const [busy, setBusy] = useState(false);

  // Card names, when the catalogs are loaded; until then a printing shows its number.
  const entries = useQuery(manifestQuery()).data;
  const results = useQueries({ queries: (entries ?? []).map((entry) => setQuery(entry)) });
  const sets = useMemo(() => {
    const out = new Map<SetKey, LoadedSet>();
    for (const result of results) if (result.data) out.set(result.data.setKey, result.data);
    return out;
    // `results` is a fresh array each render; rebuild when the loaded count changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results.filter((r) => r.data).length]);
  const nameOf = (c: PrintingChange) =>
    sets.get(c.setKey)?.cardsByBase.get(c.base)?.name ?? `#${c.base}`;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const open = points?.find((p) => p.id === openId);
  const current = useLiveQuery(
    async () => ({
      owned: (await db.owned.toArray()).filter((r) => r.count > 0),
      decksJson: (await db.deckLibrary.get('library'))?.json ?? null,
    }),
    [openId, points?.length],
  );
  const inventory = open && current ? diffInventory(current.owned, open.owned) : null;
  const decks = open && current ? diffDecks(current.decksJson, open.decksJson) : null;

  async function save() {
    setBusy(true);
    try {
      await takeRestorePoint('Saved by you', 'manual');
      showToast({ tone: 'success', message: 'Restore point saved.' });
    } finally {
      setBusy(false);
    }
  }

  async function restore(point: RestorePoint) {
    setBusy(true);
    try {
      const { undo } = await restorePoint(point, areas);
      setOpenId(null);
      showToast({
        tone: 'success',
        message: `Restored to ${when(point.createdAt)}.`,
        ...(undo && {
          action: { label: 'Undo', onAction: () => void undoRestore(undo) },
        }),
      });
    } finally {
      setBusy(false);
    }
  }

  const changes = (list: PrintingChange[], verb: string) =>
    list.length > 0 && (
      <li>
        {verb} {plural(list.length, 'printing')}:{' '}
        {list
          .slice(0, 8)
          .map((c) => `${nameOf(c)} (${c.setKey} ${c.num}) ×${c.from}→${c.to}`)
          .join(', ')}
        {list.length > 8 && `, and ${list.length - 8} more`}
      </li>
    );

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby="restore-points-title"
      onClose={onClose}
    >
      <div className={styles.header}>
        <h2 id="restore-points-title" className={styles.title}>
          Restore points
        </h2>
        <button type="button" className={styles.close} onClick={() => dialogRef.current?.close()}>
          Close
        </button>
      </div>
      <div className={styles.body}>
        <p className={styles.hint}>
          Kept on this device: a point is taken before an import or a bulk change, and once a day.
          Restoring is an ordinary edit, so your other devices follow through sync, and it takes its
          own point first so you can undo it.
        </p>
        <div>
          <button
            type="button"
            className={styles.button}
            disabled={busy}
            onClick={() => void save()}
          >
            Save a restore point now
          </button>
        </div>

        {points === undefined ? null : points.length === 0 ? (
          <p className={styles.hint}>
            No restore points yet. The first is taken tomorrow, or save one now.
          </p>
        ) : (
          <ul className={styles.list} aria-label="Restore points">
            {points.map((point) => (
              <li key={point.id} className={styles.point} data-open={point.id === openId}>
                <div>
                  <div className={styles.reason}>{point.reason}</div>
                  <div className={styles.when}>
                    {KIND_LABEL[point.kind]} · {when(point.createdAt)} ·{' '}
                    {plural(point.summary.printings, 'printing')},{' '}
                    {plural(point.summary.copies, 'copy', 'copies')},{' '}
                    {plural(point.summary.decks, 'deck')}
                  </div>
                </div>
                <button
                  type="button"
                  className={styles.button}
                  aria-expanded={point.id === openId}
                  onClick={() => setOpenId(point.id === openId ? null : point.id)}
                >
                  {point.id === openId ? 'Hide' : 'Preview'}
                </button>
                {point.id === openId && inventory && decks && (
                  <div className={styles.detail}>
                    <ul className={styles.diff} aria-label="What restoring would change">
                      {inventory.added.length +
                        inventory.removed.length +
                        inventory.changed.length ===
                        0 &&
                        decks.added.length + decks.removed.length + decks.changed.length === 0 && (
                          <li>Nothing would change: your collection already matches this point.</li>
                        )}
                      {changes(inventory.added, 'Bring back')}
                      {changes(inventory.removed, 'Remove')}
                      {changes(inventory.changed, 'Change')}
                      {inventory.copiesDelta !== 0 && (
                        <li>
                          Net {inventory.copiesDelta > 0 ? '+' : '−'}
                          {plural(Math.abs(inventory.copiesDelta), 'copy', 'copies')}.
                        </li>
                      )}
                      {decks.added.length > 0 && (
                        <li>Bring back decks: {decks.added.join(', ')}.</li>
                      )}
                      {decks.removed.length > 0 && (
                        <li>Remove decks: {decks.removed.join(', ')}.</li>
                      )}
                      {decks.changed.length > 0 && (
                        <li>Revert decks: {decks.changed.join(', ')}.</li>
                      )}
                    </ul>
                    <fieldset className={styles.areas}>
                      <legend className="visually-hidden">What to restore</legend>
                      <label>
                        <input
                          type="checkbox"
                          checked={areas.inventory}
                          onChange={(e) => setAreas({ ...areas, inventory: e.target.checked })}
                        />
                        Inventory
                      </label>
                      <label>
                        <input
                          type="checkbox"
                          checked={areas.decks}
                          onChange={(e) => setAreas({ ...areas, decks: e.target.checked })}
                        />
                        Decks
                      </label>
                    </fieldset>
                    <div>
                      <button
                        type="button"
                        className={styles.restore}
                        disabled={busy || (!areas.inventory && !areas.decks)}
                        onClick={() => void restore(point)}
                      >
                        {`Restore ${
                          areas.inventory && areas.decks
                            ? 'inventory and decks'
                            : areas.inventory
                              ? 'inventory'
                              : 'decks'
                        }`}
                      </button>{' '}
                      <button
                        type="button"
                        className={styles.danger}
                        disabled={busy}
                        onClick={() => {
                          void deleteRestorePoint(point.id);
                          setOpenId(null);
                        }}
                      >
                        Delete this point
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </dialog>
  );
}
