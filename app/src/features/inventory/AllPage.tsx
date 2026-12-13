import { Link } from '@tanstack/react-router';
import { useMemo, useState } from 'react';

import { useNarrow } from '~/ui/useNarrow';

import type { LoadedSet, SetManifestEntry } from '~/domain/catalog';
import { useSharedCollection } from '~/data/shared';
import type { SetKey } from '~/domain/types';
import { FilterChip, FilterGroup } from '~/features/binder/FilterBar';
import { useAllOwned } from '~/features/binder/useOwnership';
import { useDeckLibrary } from '~/features/decks/useDeckLibrary';
import { Loader } from '~/ui/Loader';

import styles from './AllPage.module.css';
import {
  buildAllRows,
  filterAllRows,
  placeLabel,
  sortAllRows,
  type AllRow,
  type Place,
  type PlaceKind,
  type Sort,
  type SortKey,
} from './allRows';
import { AllColumns } from './allColumns';
import { readColumns, writeColumns, type DetailColumn } from './columnPrefs';
import { InventorySubnav } from './InventoryNav';
import { InventoryLink } from './inventoryLinks';

const PLACE_FILTERS: { kind: PlaceKind; label: string }[] = [
  { kind: 'binder', label: 'In the binder' },
  { kind: 'bulk', label: 'In bulk' },
  { kind: 'deck', label: 'In a deck' },
  { kind: 'unhoused', label: 'Needs a home' },
];

type Props = {
  entries: SetManifestEntry[];
  sets: Map<SetKey, LoadedSet>;
};

/**
 * Everything you own, across every set (hidden ones too): one row per exact printing, with
 * how many copies and where each is: the binder page, row and column, the bulk box, each deck
 * holding some, and copies still waiting for a home. It is the index of the whole
 * collection, for checking a card is where you think it is before you go looking.
 */
export function AllPage({ entries, sets }: Props) {
  const { library } = useDeckLibrary();
  const shared = useSharedCollection() !== null;
  const owned = useAllOwned();
  const [query, setQuery] = useState('');
  const [hiddenSets, setHiddenSets] = useState<SetKey[]>([]);
  const [places, setPlaces] = useState<PlaceKind[]>([]);
  const [sort, setSort] = useState<Sort | null>(null);
  const [columns, setColumns] = useState<DetailColumn[]>(readColumns);
  const narrow = useNarrow();

  const setOrder = useMemo(() => entries.map((e) => e.key), [entries]);
  const all = useMemo(
    () => (owned ? buildAllRows(owned, library, sets, setOrder) : []),
    [owned, library, sets, setOrder],
  );
  const rows = useMemo(
    () => sortAllRows(filterAllRows(all, { query, hiddenSets, places }), sort, setOrder),
    [all, query, hiddenSets, places, sort, setOrder],
  );
  const copies = rows.reduce((sum, row) => sum + row.count, 0);
  const setsOwned = entries.filter((entry) => all.some((row) => row.setKey === entry.key));
  const filtering = query !== '' || hiddenSets.length > 0 || places.length > 0;

  const togglePlace = (kind: PlaceKind) =>
    setPlaces((current) =>
      current.includes(kind) ? current.filter((k) => k !== kind) : [...current, kind],
    );
  const toggleSet = (key: SetKey) =>
    setHiddenSets((current) =>
      current.includes(key) ? current.filter((k) => k !== key) : [...current, key],
    );

  /** Ascending, then descending, then back to catalog order. */
  const sortBy = (key: SortKey) =>
    setSort((current) =>
      current?.key !== key
        ? { key, dir: 'asc' }
        : current.dir === 'asc'
          ? { key, dir: 'desc' }
          : null,
    );
  const toggleColumn = (column: DetailColumn) => {
    const next = columns.includes(column)
      ? columns.filter((c) => c !== column)
      : [...columns, column];
    setColumns(next);
    writeColumns(next);
  };
  const header = (key: SortKey, label: string, className?: string) => (
    <th
      scope="col"
      className={className}
      aria-sort={sort?.key === key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
    >
      <button type="button" className={styles.sortButton} onClick={() => sortBy(key)}>
        {label}
        <span className={styles.arrow} aria-hidden="true">
          {sort?.key === key ? (sort.dir === 'asc' ? '▲' : '▼') : ''}
        </span>
      </button>
    </th>
  );

  if (narrow) {
    return (
      <div className={styles.page}>
        <InventorySubnav current="all" />
        <p className={styles.empty}>
          The Everything table is for a bigger screen. On a phone, use the Binder, List or Bulk
          tabs, or open this page on a computer.
        </p>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <InventorySubnav current="all" />
      <div className={styles.toolbar}>
        <label className={styles.search}>
          <span className="visually-hidden">Search everything you own</span>
          <input
            type="search"
            value={query}
            placeholder="Search name, number or printing…"
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <FilterGroup label="Where">
          {PLACE_FILTERS.map(({ kind, label }) => (
            <FilterChip
              key={kind}
              pressed={places.includes(kind)}
              onClick={() => togglePlace(kind)}
            >
              {label}
            </FilterChip>
          ))}
        </FilterGroup>
        <AllColumns selected={columns} onToggle={toggleColumn} />
        {setsOwned.length > 1 && (
          <FilterGroup label="Sets">
            {setsOwned.map((entry) => (
              <FilterChip
                key={entry.key}
                pressed={!hiddenSets.includes(entry.key)}
                title={entry.label}
                onClick={() => toggleSet(entry.key)}
              >
                {entry.key}
              </FilterChip>
            ))}
          </FilterGroup>
        )}
      </div>

      {owned === undefined ? (
        <Loader label="Opening your collection" />
      ) : (
        <p className={styles.summary} role="status">
          {`${copies} ${copies === 1 ? 'copy' : 'copies'} across ${rows.length} ${
            rows.length === 1 ? 'printing' : 'printings'
          }${filtering ? ' match' : ''}.`}
        </p>
      )}

      {owned !== undefined && rows.length === 0 ? (
        <p className={styles.empty}>
          {all.length === 0 ? 'Nothing in the collection yet.' : 'Nothing matches those filters.'}
        </p>
      ) : (
        owned !== undefined && (
          <div className={styles.scroller}>
            <table className={styles.table}>
              <thead>
                <tr>
                  {header('card', 'Card')}
                  {header('printing', 'Printing')}
                  {columns.includes('type') && header('type', 'Type')}
                  {columns.includes('cost') && header('cost', 'Cost', styles.num)}
                  {columns.includes('aspects') && header('aspects', 'Aspects')}
                  {columns.includes('rarity') && header('rarity', 'Rarity')}
                  {header('copies', 'Copies', styles.num)}
                  {header('where', 'Where')}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <AllRowView key={row.id} row={row} shared={shared} columns={columns} />
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </div>
  );
}

function AllRowView({
  row,
  shared,
  columns,
}: {
  row: AllRow;
  shared: boolean;
  columns: readonly DetailColumn[];
}) {
  return (
    <tr>
      <th scope="row" className={styles.card}>
        <span className={styles.name}>{row.name}</span>
        {row.subtitle && <span className={styles.subtitle}>{row.subtitle}</span>}
        <span className={styles.number}>
          {row.setKey} #{row.base}
        </span>
      </th>
      <td className={styles.printing}>
        {row.printing}
        {row.keepOut && (
          <span className={styles.tag} title="Never pulled into a deck">
            No decks
          </span>
        )}
      </td>
      {columns.includes('type') && <td>{row.type ?? ''}</td>}
      {columns.includes('cost') && <td className={styles.num}>{row.cost ?? ''}</td>}
      {columns.includes('aspects') && <td>{row.aspects.join(', ')}</td>}
      {columns.includes('rarity') && <td>{row.rarity ?? ''}</td>}
      <td className={styles.num}>{row.count}</td>
      <td>
        <ul className={styles.places}>
          {row.places.map((place, i) => (
            <li key={i} className={styles.place} data-kind={place.kind}>
              <PlaceChip place={place} row={row} shared={shared} />
            </li>
          ))}
        </ul>
      </td>
    </tr>
  );
}

function PlaceChip({ place, row, shared }: { place: Place; row: AllRow; shared: boolean }) {
  const text = (
    <>
      {placeLabel(place, row.setKey)} <span className={styles.times}>×{place.count}</span>
    </>
  );
  if (place.kind === 'binder') {
    return (
      <InventoryLink
        target={{ place: 'set', setKey: row.setKey, view: 'binder', card: row.base }}
        className={styles.link}
      >
        {text}
      </InventoryLink>
    );
  }
  if (place.kind === 'deck' && !shared) {
    return (
      <Link to="/decks/$deckId" params={{ deckId: place.deckId }} className={styles.link}>
        {text}
      </Link>
    );
  }
  return <>{text}</>;
}
