import { Link } from '@tanstack/react-router';
import { useMemo, useState } from 'react';

import { useNarrow } from '~/ui/useNarrow';

import type { LoadedSet, SetManifestEntry } from '~/domain/catalog';
import { useSharedCollection } from '~/data/shared';
import type { SetKey } from '~/domain/types';
import { EMPTY_FILTERS, hasActiveFilters, type Filters } from '~/features/binder/cardRows';
import { AspectIcons } from '~/features/binder/AspectIcons';
import { RarityBadge } from '~/features/binder/RarityBadge';
import { CostBadge } from '~/features/decks/CostBadge';
import { FilterBar, FilterChip, FilterGroup } from '~/features/binder/FilterBar';
import { variantLabel, VARIANTS, type VariantSlug } from '~/domain/catalog';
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
  type CopyBand,
  type RowFlag,
  type Place,
  type PlaceKind,
  type Sort,
  type SortKey,
} from './allRows';
import { AllColumns } from './allColumns';
import { allCsvFilename, allRowsCsv, downloadCsv } from './allCsv';
import { readColumns, writeColumns, type DetailColumn } from './columnPrefs';
import { InventorySubnav } from './InventoryNav';
import { InventoryLink } from './inventoryLinks';

const COPY_BANDS: { band: CopyBand; label: string }[] = [
  { band: '1', label: '1' },
  { band: '2', label: '2' },
  { band: '3', label: '3' },
  { band: 'more', label: 'More than 3' },
];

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
  const [chips, setChips] = useState<Filters>(EMPTY_FILTERS);
  const [variants, setVariants] = useState<VariantSlug[]>([]);
  const [copyBands, setCopyBands] = useState<CopyBand[]>([]);
  const [flags, setFlags] = useState<RowFlag[]>([]);
  const [sort, setSort] = useState<Sort | null>(null);
  const [columns, setColumns] = useState<DetailColumn[]>(readColumns);
  const narrow = useNarrow();

  const setOrder = useMemo(() => entries.map((e) => e.key), [entries]);
  const all = useMemo(
    () => (owned ? buildAllRows(owned, library, sets, setOrder) : []),
    [owned, library, sets, setOrder],
  );
  const rows = useMemo(
    () =>
      sortAllRows(
        filterAllRows(all, {
          query,
          hiddenSets,
          places,
          chips,
          variants,
          copies: copyBands,
          flags,
        }),
        sort,
        setOrder,
      ),
    [all, query, hiddenSets, places, chips, variants, copyBands, flags, sort, setOrder],
  );
  const copies = rows.reduce((sum, row) => sum + row.count, 0);
  const setsOwned = entries.filter((entry) => all.some((row) => row.setKey === entry.key));
  const printingsOwned = VARIANTS.filter((v) => all.some((row) => row.variant === v));
  const filtering =
    query !== '' ||
    hiddenSets.length > 0 ||
    places.length > 0 ||
    hasActiveFilters(chips) ||
    variants.length + copyBands.length + flags.length > 0;
  const toggle = <T,>(set: (fn: (current: T[]) => T[]) => void, value: T) =>
    set((current) =>
      current.includes(value) ? current.filter((v) => v !== value) : [...current, value],
    );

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
        <button
          type="button"
          className={styles.export}
          disabled={rows.length === 0}
          title="Download the rows shown, with the columns shown, as a CSV file"
          onClick={() => downloadCsv(allRowsCsv(rows, columns), allCsvFilename(new Date()))}
        >
          Export CSV
        </button>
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

      <FilterBar
        filters={chips}
        onChange={setChips}
        omit={['status', 'name']}
        extra={{
          active: variants.length + copyBands.length + flags.length,
          onClear: () => {
            setVariants([]);
            setCopyBands([]);
            setFlags([]);
          },
          groups: (
            <>
              <FilterGroup label="Printing">
                {printingsOwned.map((v) => (
                  <FilterChip
                    key={v}
                    pressed={variants.includes(v)}
                    onClick={() => toggle(setVariants, v)}
                  >
                    {variantLabel(v)}
                  </FilterChip>
                ))}
              </FilterGroup>
              <FilterGroup label="Copies">
                {COPY_BANDS.map(({ band, label }) => (
                  <FilterChip
                    key={band}
                    pressed={copyBands.includes(band)}
                    onClick={() => toggle(setCopyBands, band)}
                  >
                    {label}
                  </FilterChip>
                ))}
              </FilterGroup>
              <FilterGroup label="Flags">
                <FilterChip
                  pressed={flags.includes('noDecks')}
                  title="Marked never to go into a deck"
                  onClick={() => toggle(setFlags, 'noDecks')}
                >
                  No decks
                </FilterChip>
                <FilterChip
                  pressed={flags.includes('toConfirm')}
                  title="Promos of a card with several promo numbers, not yet confirmed"
                  onClick={() => toggle(setFlags, 'toConfirm')}
                >
                  Promos to confirm
                </FilterChip>
              </FilterGroup>
            </>
          ),
        }}
      />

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
      {columns.includes('cost') && (
        <td className={styles.num}>
          <CostBadge cost={row.cost} />
        </td>
      )}
      {columns.includes('aspects') && (
        <td>
          <AspectIcons aspects={row.aspects} className={styles.aspects} />
          <span className="visually-hidden">{row.aspects.join(', ')}</span>
        </td>
      )}
      {columns.includes('rarity') && (
        <td>
          <RarityBadge rarity={row.rarity} title={row.rarity} className={styles.rarity}>
            <span className="visually-hidden">{row.rarity}</span>
          </RarityBadge>
        </td>
      )}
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
