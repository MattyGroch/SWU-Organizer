import { Link } from '@tanstack/react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';

import { assignPromoCopies } from '~/data/promoCheck';
import { db } from '~/data/db';
import { readDeckLibrary } from '~/data/deckLibrary';
import { rebuildLedger } from '~/data/ledger';
import { restoreCard } from '~/data/pocket';
import {
  artUrl,
  exactLabel,
  exactShortLabel,
  type LoadedSet,
  type Printing,
} from '~/domain/catalog';
import { binderLayout } from '~/domain/binder';
import { cardKey, deckHoldings } from '~/domain/deckBuild';
import { promoGroups, type PromoGroup } from '~/domain/promoCheck';
import { isLandscapeArt } from '~/domain/artSelection';
import type { SetKey } from '~/domain/types';
import { useToast } from '~/ui/toastContext';

import styles from './PromoCheckPage.module.css';

const groupKey = (g: Pick<PromoGroup, 'setKey' | 'base' | 'variant'>) =>
  `${g.setKey}:${g.base}:${g.variant}`;

/** Where a card's promo copies are, for going to look at the real thing. */
function whereLines(group: PromoGroup, decks: { name: string; copies: number }[]): string[] {
  const inDecks = decks.reduce((sum, d) => sum + d.copies, 0);
  const lines: string[] = [];
  const inBinder = Math.max(0, group.total - group.bulk - group.unhoused - inDecks);
  if (inBinder > 0) {
    const { page, row, column } = binderLayout(group.base);
    lines.push(
      `Binder: ${group.setKey} page ${page}, row ${row}, column ${column}, ${inBinder} ${inBinder === 1 ? 'copy' : 'copies'}`,
    );
  }
  if (group.bulk > 0) lines.push(`Bulk box: ${group.bulk}`);
  for (const deck of decks) lines.push(`In deck ${deck.name || '(unnamed)'}: ${deck.copies}`);
  if (group.unhoused > 0) lines.push(`Not put away yet: ${group.unhoused}`);
  return lines;
}

/**
 * The one-time pass over promos the collection can't tell apart: a card with several promo
 * numbers (`P25-95`, `G25-2`) whose copies were recorded under the first. One card at a
 * time: a picture of every version, what is recorded now, and where the copies are, so each
 * can be checked against the real card. Copies keep their homes; this only says which version.
 */
export function PromoCheckPage({ sets }: { sets: Map<SetKey, LoadedSet> }) {
  const showToast = useToast();
  const owned = useLiveQuery(
    () => db.owned.filter((r) => r.variant === 'promo' || r.variant === 'promo-foil').toArray(),
    [],
  );
  const library = useLiveQuery(() => readDeckLibrary(), []);
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [startedWith, setStartedWith] = useState<number | undefined>();
  const [draft, setDraft] = useState<{ key: string; counts: Record<string, number> } | null>(null);
  const [busy, setBusy] = useState(false);

  const groups = useMemo(() => promoGroups(owned ?? [], sets), [owned, sets]);
  const todo = groups.filter((g) => g.unchecked);
  const queue = todo.filter((g) => !skipped.has(groupKey(g)));
  const current = queue[0];
  const total = startedWith ?? todo.length;
  if (startedWith === undefined && owned && todo.length > 0) setStartedWith(todo.length);

  const decks = useMemo(() => {
    const byKey = new Map<string, { name: string; copies: number }[]>();
    if (!library || !current) return byKey;
    const names = new Map(library.customDecks.map((d) => [d.id, d.name]));
    for (const [deckId, holdings] of deckHoldings(library)) {
      for (const [key, homes] of holdings) {
        if (key !== cardKey(current.setKey, current.base)) continue;
        const copies = (homes.binder[current.variant] ?? 0) + (homes.bulk[current.variant] ?? 0);
        if (copies > 0) {
          byKey.set(key, [...(byKey.get(key) ?? []), { name: names.get(deckId) ?? '', copies }]);
        }
      }
    }
    return byKey;
  }, [library, current]);

  if (!owned || !library) return null;

  if (!current) {
    return (
      <div className={styles.page}>
        <h1 className={styles.title}>Promo check</h1>
        <div className={styles.empty}>
          <p>
            {todo.length > 0
              ? `${todo.length} skipped ${todo.length === 1 ? 'card is' : 'cards are'} still waiting.`
              : 'Every promo with more than one version is confirmed.'}
          </p>
          {todo.length > 0 && (
            <button type="button" className={styles.primary} onClick={() => setSkipped(new Set())}>
              Go back to the skipped ones
            </button>
          )}
          <Link to="/intake" className={styles.action}>
            Back to Intake
          </Link>
        </div>
      </div>
    );
  }

  const card = sets.get(current.setKey)?.cardsByBase.get(current.base);
  const key = groupKey(current);
  const counts = draft?.key === key ? draft.counts : current.held;
  const assigned = current.options.reduce((sum, o) => sum + (counts[o.num] ?? 0), 0);
  const balanced = assigned === current.total;
  const landscape = isLandscapeArt(card?.type);
  const position = Math.min(total, total - queue.length + 1);
  const where = whereLines(current, decks.get(cardKey(current.setKey, current.base)) ?? []);
  const showPicker = current.total === 1;
  // An `F` twin (`C25-5F`) has no picture of its own: it shows its plain promo's. Any other
  // number, a foil's own like `SECOP-27`, is its own picture.
  const allPrintings = sets.get(current.setKey)?.exactByBase.get(current.base) ?? [];
  const pictureFor = (option: Printing) => {
    const plain = option.num.replace(/F$/, '');
    return option.num !== plain && allPrintings.some((p) => p.num === plain) ? plain : option.num;
  };

  const setCount = (num: string, next: number) => {
    const out: Record<string, number> = { ...counts, [num]: Math.max(0, next) };
    setDraft({ key, counts: out });
  };

  async function save(final: Record<string, number>, message: string) {
    setBusy(true);
    try {
      const result = await assignPromoCopies(
        current!.setKey,
        current!.base,
        current!.variant,
        final,
        current!.options.map((o) => o.num),
      );
      if (!result.changed) {
        showToast({ tone: 'danger', message: 'Those counts do not add up to your copies.' });
        return;
      }
      await rebuildLedger();
      setDraft(null);
      showToast({
        tone: 'success',
        message,
        action: {
          label: 'Undo',
          onAction: async () => {
            await restoreCard(result.before);
            await rebuildLedger();
          },
        },
      });
    } finally {
      setBusy(false);
    }
  }

  const name = card?.name ?? `#${current.base}`;
  return (
    <div className={styles.page}>
      <header>
        <h1 className={styles.title}>Promo check</h1>
        <p className={styles.lead}>
          These cards have more than one promo version, and your collection only knows which you own
          if you say so. Compare each with the real card. Nothing moves: copies stay wherever they
          are.
        </p>
      </header>

      <section className={styles.card} aria-label={`Promo check for ${name}`}>
        <p className={styles.progress}>
          Card {position} of {total}
        </p>
        <h2 className={styles.name}>
          {name}
          {card?.subtitle ? `, ${card.subtitle}` : ''}{' '}
          <span className={styles.fine}>
            ({current.setKey} #{current.base}), {current.total}{' '}
            {current.total === 1 ? 'copy' : 'copies'}
          </span>
        </h2>

        <ul className={styles.where} aria-label="Where your copies are">
          {where.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>

        <ul className={styles.tiles} aria-label="Versions">
          {current.options.map((option) => {
            const count = counts[option.num] ?? 0;
            const label = exactLabel(option, current.options);
            const recorded = (current.held[option.num] ?? 0) > 0;
            const picture = (
              <>
                <img
                  className={`${styles.art} ${landscape ? styles.landscape : ''}`}
                  src={artUrl(current.setKey, pictureFor(option))}
                  alt=""
                  loading="lazy"
                />
                <span className={styles.caption}>
                  {exactShortLabel(option, current.options)} · {option.num}
                </span>
                {recorded && <span className={styles.badge}>Recorded now</span>}
              </>
            );
            return (
              <li key={option.num} className={styles.tile} data-count={count}>
                {showPicker ? (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={count === 1}
                    aria-label={`${name}, ${label}`}
                    className={styles.pick}
                    onClick={() =>
                      setDraft({
                        key,
                        counts: Object.fromEntries(
                          current.options.map((o) => [o.num, o.num === option.num ? 1 : 0]),
                        ),
                      })
                    }
                  >
                    {picture}
                  </button>
                ) : (
                  <>
                    <div className={styles.pick}>{picture}</div>
                    <span className={styles.stepper}>
                      <button
                        type="button"
                        className={styles.action}
                        aria-label={`Fewer ${label}`}
                        disabled={count === 0}
                        onClick={() => setCount(option.num, count - 1)}
                      >
                        −
                      </button>
                      <span className={styles.qty} aria-label={`${label} copies`}>
                        {count}
                      </span>
                      <button
                        type="button"
                        className={styles.action}
                        aria-label={`More ${label}`}
                        disabled={assigned >= current.total}
                        onClick={() => setCount(option.num, count + 1)}
                      >
                        +
                      </button>
                    </span>
                  </>
                )}
              </li>
            );
          })}
        </ul>

        {!showPicker && (
          <p className={styles.fine} role="status">
            {assigned} of {current.total} copies assigned.
          </p>
        )}

        <div className={styles.footer}>
          <button
            type="button"
            className={styles.primary}
            disabled={busy || !balanced}
            onClick={() =>
              void save(
                draft?.key === key ? draft.counts : current.held,
                `${name}: promo versions saved.`,
              )
            }
          >
            {draft?.key === key ? 'Save' : 'Looks right'}
          </button>
          <button
            type="button"
            className={styles.action}
            disabled={busy}
            onClick={() => {
              setDraft(null);
              setSkipped(new Set([...skipped, key]));
            }}
          >
            Skip for now
          </button>
          <Link to="/intake" className={styles.action}>
            Stop
          </Link>
        </div>
      </section>
    </div>
  );
}
