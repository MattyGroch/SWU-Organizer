import { useEffect, useRef } from 'react';

import type { PreconCatalogEntry } from '~/domain/precons';

import styles from './PreconList.module.css';

type Props = {
  precons: PreconCatalogEntry[];
  ownership: Record<string, number>;
  onToggle: (key: string) => void;
  onSetOwned: (keys: string[], owned: boolean) => void;
  onClose: () => void;
};

/**
 * Dialog for marking which preconstructed decks you own.
 *
 * Owning one lists it in My decks. It stays sealed, and its cards are part of your
 * collection, until a deck you are building needs a card only a precon has and you choose
 * to take it from there; the precon is then marked as missing that card.
 */
export function PreconList({ precons, ownership, onToggle, onSetOwned, onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const bySet = new Map<string, PreconCatalogEntry[]>();
  for (const precon of precons) {
    const list = bySet.get(precon.setKey) ?? [];
    list.push(precon);
    bySet.set(precon.setKey, list);
  }

  const isOwned = (key: string) => (ownership[key] ?? 0) > 0;
  const ownedCount = precons.filter((p) => isOwned(p.key)).length;
  const allKeys = precons.map((p) => p.key);

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      onClose={onClose}
      aria-labelledby="manage-precons-title"
    >
      <div className={styles.dialogHeader}>
        <h2 id="manage-precons-title" className={styles.title}>
          Manage precons
        </h2>
        <span className={styles.count}>
          {ownedCount} of {precons.length} owned
        </span>
        <span className={styles.bulk}>
          <button
            type="button"
            className={styles.link}
            disabled={ownedCount === precons.length}
            onClick={() => onSetOwned(allKeys, true)}
          >
            Own all
          </button>
          <button
            type="button"
            className={styles.link}
            disabled={ownedCount === 0}
            onClick={() => onSetOwned(allKeys, false)}
          >
            Clear all
          </button>
        </span>
        <button type="button" className={styles.close} onClick={() => dialogRef.current?.close()}>
          Done
        </button>
      </div>
      <div className={styles.dialogBody}>
        <p className={styles.lead}>
          Owned precons are listed in My decks, and their cards are part of your inventory. They
          stay sealed unless you choose to take a card from one for a deck. A precon can only be
          removed while it is complete.
        </p>

        <div className={styles.groups}>
          {[...bySet.entries()].map(([setKey, entries]) => {
            const keys = entries.map((e) => e.key);
            const ownedHere = keys.filter(isOwned).length;
            return (
              <section key={setKey} className={styles.group} aria-label={`${setKey} precons`}>
                <div className={styles.groupHeader}>
                  <h3 className={styles.groupTitle}>{setKey}</h3>
                  <span className={styles.groupCount}>
                    {ownedHere}/{entries.length}
                  </span>
                  <span className={styles.bulk}>
                    <button
                      type="button"
                      className={styles.link}
                      disabled={ownedHere === entries.length}
                      onClick={() => onSetOwned(keys, true)}
                      aria-label={`Own all ${setKey} precons`}
                    >
                      All
                    </button>
                    <button
                      type="button"
                      className={styles.link}
                      disabled={ownedHere === 0}
                      onClick={() => onSetOwned(keys, false)}
                      aria-label={`Clear ${setKey} precons`}
                    >
                      None
                    </button>
                  </span>
                </div>
                <ul className={styles.tiles}>
                  {entries.map((precon) => {
                    const owned = isOwned(precon.key);
                    return (
                      <li key={precon.key}>
                        <button
                          type="button"
                          className={styles.tile}
                          aria-pressed={owned}
                          onClick={() => onToggle(precon.key)}
                        >
                          <span className={styles.check} aria-hidden="true">
                            {owned ? '✓' : ''}
                          </span>
                          <span className={styles.label}>{precon.label}</span>
                          <span className={styles.aspect}>{precon.aspect}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      </div>
    </dialog>
  );
}
