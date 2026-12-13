import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';

import { listChanges } from '~/data/changeLog';
import { undoEntries, type UndoResult } from '~/data/undoChange';
import { exactLabel, variantLabel, type LoadedSet } from '~/domain/catalog';
import {
  deckLines,
  changeKind,
  groupEntries,
  mergeSyncGroups,
  ownedLines,
  summarizeGroup,
  type ChangeEntry,
  type OwnedSnap,
} from '~/domain/changeLog';
import type { SavedDeck } from '~/domain/decks';
import type { SetKey } from '~/domain/types';
import { useToast } from '~/ui/toastContext';

import styles from './HistoryPage.module.css';

const DAY = 86_400_000;
const RANGES = [
  ['Any time', Infinity],
  ['Last 24 hours', 1],
  ['Last 7 days', 7],
  ['Last 30 days', 30],
] as const;

const when = (at: number) =>
  new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** What one entry is about, and what changed, as readable text. */
function describe(
  entry: ChangeEntry,
  sets: ReadonlyMap<SetKey, LoadedSet>,
): { what: string; detail: string; lines: string[] } {
  if (entry.area === 'inventory') {
    const snap = (entry.after ?? entry.before) as OwnedSnap;
    const set = sets.get(snap.setKey);
    const name = set?.cardsByBase.get(snap.base)?.name ?? `#${snap.base}`;
    const printing = set?.printingsByBase.get(snap.base)?.find((p) => p.num === snap.num);
    const label = printing
      ? exactLabel(printing, set?.printingsByBase.get(snap.base) ?? [])
      : variantLabel(snap.variant);
    return {
      what: name,
      detail: `${snap.setKey} ${snap.num} · ${label}`,
      lines: ownedLines(entry.before as OwnedSnap | null, entry.after as OwnedSnap | null),
    };
  }
  const before = entry.before as SavedDeck | null;
  const after = entry.after as SavedDeck | null;
  return {
    what: (after ?? before)?.name ?? entry.key,
    detail: 'Deck',
    lines: deckLines(before, after).map((l) => {
      if (!l.card) return l.text;
      const name = sets.get(l.card.setKey)?.cardsByBase.get(l.card.base)?.name ?? `#${l.card.base}`;
      return `${name}: ${l.text}`;
    }),
  };
}

/** Changes made by another device arriving through sync belong to that device's history. */
/** Two arrows chasing each other: "this came from another device". */
function SyncIcon() {
  return (
    <svg
      className={styles.synced}
      viewBox="0 0 24 24"
      role="img"
      aria-label="From another device"
      fill="currentColor"
    >
      <title>From another device</title>
      <path d="M6.876 15.124C7.93 16.849 9.831 18 12 18c2.612 0 4.835-1.67 5.659-4h2.089c-.888 3.45-4.02 6-7.748 6-2.72 0-5.123-1.357-6.568-3.432L3 19v-6h6l-2.124 2.124Zm10.249-6.248C16.07 7.151 14.17 6 12 6 9.387 6 7.164 7.67 6.34 10H4.25C5.138 6.55 8.271 4 12 4c2.72 0 5.123 1.357 6.569 3.431L21 5v6h-6l2.125-2.125Z" />
    </svg>
  );
}

const SYNCED = 'Sync from another device';
const NOT_UNDOABLE = new Set(['Sync from another device', 'First sync']);

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Large groups, like an import, ask first. */
const CONFIRM_ABOVE = 20;

/**
 * Every change to the collection and decks on this device: what changed, when, and what
 * caused it, grouped by action. Read-only for now; undo comes later.
 */
export function HistoryPage({ sets }: { sets: ReadonlyMap<SetKey, LoadedSet> }) {
  const entries = useLiveQuery(() => listChanges(), []);
  const showToast = useToast();
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState('');
  const [source, setSource] = useState('');
  const [area, setArea] = useState('');
  const [range, setRange] = useState(0);

  const sources = useMemo(
    () => [...new Set((entries ?? []).map((e) => e.source))].sort(),
    [entries],
  );

  function report(result: UndoResult, retry?: () => void) {
    const parts = [
      result.undone > 0 && `Undid ${plural(result.undone, 'change')}.`,
      result.conflicts.length > 0 &&
        `${plural(result.conflicts.length, 'change')} left alone because the card or deck has changed since.`,
      result.alreadyUndone > 0 && `${plural(result.alreadyUndone, 'change')} already undone.`,
    ].filter(Boolean);
    showToast({
      tone: result.undone > 0 ? 'success' : 'info',
      message: parts.join(' ') || 'Nothing to undo.',
      ...(retry &&
        result.conflicts.length > 0 && {
          action: { label: 'Set it back anyway', onAction: retry },
        }),
    });
  }

  async function undo(list: ChangeEntry[]) {
    if (list.length > CONFIRM_ABOVE) {
      const ok = window.confirm(
        `Undo ${list.length} changes? Anything edited since is left alone. A restore point is saved first.`,
      );
      if (!ok) return;
    }
    setBusy(true);
    try {
      const result = await undoEntries(list);
      // One change can be forced; a whole action never is, so a bulk undo can't overwrite later work.
      report(result, list.length === 1 ? () => void undoEntries(list, { force: true }) : undefined);
    } finally {
      setBusy(false);
    }
  }

  const groups = useMemo(() => {
    const cutoff = RANGES[range]![1] === Infinity ? 0 : Date.now() - RANGES[range]![1] * DAY;
    const needle = text.trim().toLowerCase();
    const kept = (entries ?? []).filter(
      (e) =>
        e.at >= cutoff &&
        (!source || e.source === source) &&
        (!area || e.area === area) &&
        (!needle || describe(e, sets).what.toLowerCase().includes(needle)),
    );
    return mergeSyncGroups(groupEntries(kept));
  }, [entries, text, source, area, range, sets]);

  return (
    <section className={styles.page}>
      <h1 className={styles.title}>History</h1>
      <p className={styles.lead}>
        Changes to your collection and decks on this device, newest first, grouped by what caused
        them. Kept for 90 days. Undo puts a change back, unless the card or deck has been edited
        since; a restore point is saved first.
      </p>
      <div className={styles.filters}>
        <input
          type="search"
          aria-label="Search by card or deck"
          placeholder="Search by card or deck"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <select aria-label="Cause" value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">Any cause</option>
          {sources.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <select aria-label="Area" value={area} onChange={(e) => setArea(e.target.value)}>
          <option value="">Inventory and decks</option>
          <option value="inventory">Inventory</option>
          <option value="decks">Decks</option>
        </select>
        <select aria-label="When" value={range} onChange={(e) => setRange(Number(e.target.value))}>
          {RANGES.map(([label], i) => (
            <option key={label} value={i}>
              {label}
            </option>
          ))}
        </select>
      </div>
      {entries === undefined ? null : groups.length === 0 ? (
        <p className={styles.empty}>
          {entries.length === 0
            ? 'Nothing logged yet. Changes you make from now on will show up here.'
            : 'No changes match those filters.'}
        </p>
      ) : (
        <ul className={styles.groups}>
          {groups.map((group) => (
            <li key={group.groupId} className={styles.group}>
              <details>
                <summary className={styles.summary}>
                  {(() => {
                    const summary = summarizeGroup(group.entries);
                    const n = group.entries.length;
                    const fallback = `${n} ${n === 1 ? 'change' : 'changes'}`;
                    // Another device's action: say what it did, and tag where it came from.
                    if (group.source === SYNCED) {
                      return (
                        <>
                          <SyncIcon />
                          <span className={styles.source}>{summary || fallback}</span>
                          <span
                            className={styles.when}
                            title="When this device received the change, not when it was made"
                          >
                            Synced {when(group.at)}
                          </span>
                        </>
                      );
                    }
                    return (
                      <>
                        <span className={styles.source}>{group.source}</span>
                        <span className={styles.when}>{when(group.at)}</span>
                        <span className={styles.count}>{summary || fallback}</span>
                      </>
                    );
                  })()}
                </summary>
                {!NOT_UNDOABLE.has(group.source) && group.entries.some((e) => !e.undone) && (
                  <div className={styles.groupActions}>
                    <button
                      type="button"
                      className={styles.undo}
                      disabled={busy}
                      onClick={() => void undo(group.entries)}
                    >
                      {group.entries.length === 1 ? 'Undo' : `Undo all ${group.entries.length}`}
                    </button>
                  </div>
                )}
                <ul className={styles.entries}>
                  {group.entries.slice(0, 200).map((entry) => {
                    const { what, detail, lines } = describe(entry, sets);
                    return (
                      <li key={entry.id} className={styles.entry}>
                        <div className={styles.card}>
                          <span className={styles.what}>{what}</span>
                          <span className={styles.detail}>{detail}</span>
                        </div>
                        <ul className={styles.chips}>
                          {(lines.length ? lines : ['changed']).map((line) => (
                            <li key={line} className={styles.chip} data-kind={changeKind(entry)}>
                              {line}
                            </li>
                          ))}
                          {entry.undone ? (
                            <li className={styles.undone}>Undone</li>
                          ) : (
                            !NOT_UNDOABLE.has(entry.source) &&
                            group.entries.length > 1 && (
                              <li>
                                <button
                                  type="button"
                                  className={styles.undo}
                                  disabled={busy}
                                  onClick={() => void undo([entry])}
                                >
                                  Undo
                                </button>
                              </li>
                            )
                          )}
                        </ul>
                      </li>
                    );
                  })}
                  {group.entries.length > 200 && (
                    <li className={styles.count}>and {group.entries.length - 200} more</li>
                  )}
                </ul>
              </details>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
