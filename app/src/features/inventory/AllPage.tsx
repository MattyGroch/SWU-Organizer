import { Link } from '@tanstack/react-router';
import { useMemo, useState } from 'react';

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
  type AllRow,
  type Place,
  type PlaceKind,
} from './allRows';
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

  const setOrder = useMemo(() => entries.map((e) => e.key), [entries]);
  const all = useMemo(
    () => (owned ? buildAllRows(owned, library, sets, setOrder) : []),
    [owned, library, sets, setOrder],
  );
  const rows = filterAllRows(all, { query, hiddenSets, places });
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
                  <th scope="col">Card</th>
                  <th scope="col">Printing</th>
                  <th scope="col" className={styles.num}>
                    Copies
                  </th>
                  <th scope="col">Where</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <AllRowView key={row.id} row={row} shared={shared} />
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </div>
  );
}

function AllRowView({ row, shared }: { row: AllRow; shared: boolean }) {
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
