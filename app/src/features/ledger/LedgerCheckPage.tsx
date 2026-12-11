import { useCallback, useEffect, useState } from 'react';

import { db } from '~/data/db';
import { readDeckLibrary } from '~/data/deckLibrary';
import { variantLabel, type LoadedSet } from '~/domain/catalog';
import {
  deriveLedger,
  findDrift,
  ledgerTotals,
  type DerivedLedger,
  type Drift,
  type Totals,
} from '~/domain/ledgerDerive';
import type { SetKey } from '~/domain/types';

import styles from './LedgerCheckPage.module.css';

type Report = {
  totals: Totals;
  ledger: DerivedLedger;
  drift: Drift[];
  deckNames: Map<string, string>;
};

async function buildReport(): Promise<Report> {
  const [rows, library] = await Promise.all([db.owned.toArray(), readDeckLibrary()]);
  const ledger = deriveLedger(rows, library);
  return {
    totals: ledgerTotals(rows, ledger),
    ledger,
    drift: findDrift(rows, library, ledger),
    deckNames: new Map(library.customDecks.map((deck) => [deck.id, deck.name])),
  };
}

/**
 * A read-only look at the master ledger worked out from the collection and decks as they
 * are now (docs/ledger-v3.md). It writes nothing. It is where the real data is checked
 * before the stored ledger replaces the derivation: every copy should land in exactly one
 * home, and anything that doesn't is listed for a person to look at.
 */
export function LedgerCheckPage({ sets }: { sets: Map<SetKey, LoadedSet> }) {
  const [report, setReport] = useState<Report | null>(null);
  const [failed, setFailed] = useState(false);

  const run = useCallback(() => {
    setFailed(false);
    buildReport().then(setReport, () => setFailed(true));
  }, []);
  useEffect(run, [run]);

  const name = (setKey: SetKey, base: number) =>
    sets.get(setKey)?.cardsByBase.get(base)?.name ?? `#${base}`;

  if (failed) return <p className={styles.lead}>Could not read the collection.</p>;
  if (!report) return <p className={styles.lead}>Working it out…</p>;

  const { totals, ledger, drift, deckNames } = report;
  const accounted = totals.binder + totals.bulk + totals.inDecks;
  const balanced = accounted === totals.owned;

  return (
    <div className={styles.page}>
      <header>
        <h1 className={styles.title}>Ledger check</h1>
        <p className={styles.lead}>
          Where every copy you own is, worked out from your collection and decks as they are now.
          Nothing here is saved or changed.
        </p>
      </header>

      <section aria-labelledby="ledger-totals">
        <h2 id="ledger-totals" className={styles.heading}>
          Totals
        </h2>
        <dl className={styles.totals}>
          <dt>Copies owned</dt>
          <dd>{totals.owned}</dd>
          <dt>In binders</dt>
          <dd>{totals.binder}</dd>
          <dt>In the bulk box</dt>
          <dd>{totals.bulk}</dd>
          <dt>In decks</dt>
          <dd>{totals.inDecks}</dd>
        </dl>
        <p className={balanced ? styles.good : styles.bad}>
          {balanced
            ? 'Every copy is in exactly one place.'
            : `Out by ${totals.owned - accounted}: some copies are in no place.`}
        </p>
      </section>

      <section aria-labelledby="ledger-unverified">
        <h2 id="ledger-unverified" className={styles.heading}>
          Deck copies not in your inventory ({totals.unverified})
        </h2>
        {ledger.unverified.length === 0 ? (
          <p className={styles.good}>None.</p>
        ) : (
          <ul className={styles.list}>
            {ledger.unverified.map((u, i) => (
              <li key={i}>
                <strong>{u.count}×</strong> {name(u.setKey, u.base)} ({u.setKey}),{' '}
                {variantLabel(u.variant)}, in <em>{deckNames.get(u.deckId) ?? u.deckName}</em> (
                {u.home.endsWith(':side') ? 'sideboard' : 'main deck'})
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="ledger-drift">
        <h2 id="ledger-drift" className={styles.heading}>
          Where today’s numbers disagree ({drift.length})
        </h2>
        {drift.length === 0 ? (
          <p className={styles.good}>None. The binder and bulk box match what the app shows.</p>
        ) : (
          <>
            <p className={styles.lead}>
              The app shows one number for these and the ledger works out another, usually because a
              deck and the binder both count the same copy.
            </p>
            <ul className={styles.list}>
              {drift.map((d, i) => (
                <li key={i}>
                  {name(d.setKey, d.base)} ({d.setKey}), {variantLabel(d.variant)}, {d.place}: app
                  shows {d.shown}, ledger {d.ledger}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section aria-labelledby="ledger-ambiguous">
        <h2 id="ledger-ambiguous" className={styles.heading}>
          Printings to confirm ({ledger.ambiguous.length})
        </h2>
        {ledger.ambiguous.length === 0 ? (
          <p className={styles.good}>None.</p>
        ) : (
          <>
            <p className={styles.lead}>
              A deck records a printing type, not the exact card. Where you own more than one of
              that type, the first was picked.
            </p>
            <ul className={styles.list}>
              {ledger.ambiguous.map((a, i) => (
                <li key={i}>
                  {name(a.setKey, a.base)} ({a.setKey}), {variantLabel(a.variant)} in{' '}
                  <em>{deckNames.get(a.deckId) ?? a.deckId}</em>: {a.nums.join(', ')}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <button type="button" className={styles.button} onClick={run}>
        Check again
      </button>
    </div>
  );
}
