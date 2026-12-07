import { useMemo, useState, type CSSProperties } from 'react';

import type { LoadedSet, SetManifestEntry } from '~/domain/catalog';
import { useSharedCollection } from '~/data/shared';
import type { SetKey } from '~/domain/types';
import { useAllOwned } from '~/features/binder/useOwnership';
import { setAccent } from '~/features/binder/setAccent';
import { AspectIcons } from '~/features/binder/AspectIcons';
import { EMPTY_FILTERS, hasActiveFilters, type Filters } from '~/features/binder/cardRows';
import { FilterBar, FilterChip, FilterGroup } from '~/features/binder/FilterBar';
import { RarityBadge } from '~/features/binder/RarityBadge';
import { useDeckLibrary } from '~/features/decks/useDeckLibrary';
import { formatUsd } from '~/ui/format';
import { Loader } from '~/ui/Loader';

import styles from './BulkPage.module.css';
import { filterBulkRows } from './bulkFilters';
import {
  buildBulkRows,
  groupBulkRows,
  printingsLabel,
  sectionRarity,
  sortByValue,
  totalValue,
  type BulkRow,
  type BulkSectionKey,
} from './bulkRows';
import { BulkSelectionBar } from './BulkSelectionBar';
import { isSelectable, rowId } from './bulkSelection';
import { InventorySubnav } from './InventoryNav';
import { InventoryLink } from './inventoryLinks';
import { RemoveFromBulkDialog } from './RemoveFromBulkDialog';
import { SelectBox } from './SelectBox';
import { useBulkSelection } from './useBulkSelection';

/** A set chip lights in its set's accent; sets without one (promos, starters) keep the HUD's. */
function chipColor(key: SetKey): CSSProperties | undefined {
  const accent = setAccent(key);
  return accent ? ({ '--chip-color': accent } as CSSProperties) : undefined;
}

const COLLAPSED_KEY = 'bulk:collapsed';

function readCollapsed(): Set<BulkSectionKey> {
  try {
    const raw = localStorage.getItem(COLLAPSED_KEY);
    return new Set(raw ? (JSON.parse(raw) as BulkSectionKey[]) : []);
  } catch {
    return new Set();
  }
}

function writeCollapsed(collapsed: Set<BulkSectionKey>) {
  try {
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...collapsed]));
  } catch {
    // A remembered fold is a convenience; losing it is fine.
  }
}

type Props = {
  entries: SetManifestEntry[];
  sets: Map<SetKey, LoadedSet>;
};

/**
 * The bulk box: every copy beyond the binder's playsets, across every set — hidden sets
 * too, since their cards are just as real. The box itself is one unsorted pile, so this
 * list is how you find out whether a card is in it before you go digging.
 */
export function BulkPage({ entries, sets }: Props) {
  const { library } = useDeckLibrary();
  /** A share link: the box to look through, with nothing to take out of it. */
  const readOnly = useSharedCollection() !== null;
  const allOwned = useAllOwned();
  const owned = useMemo(() => allOwned?.filter((row) => (row.bulk ?? 0) > 0), [allOwned]);
  const [query, setQuery] = useState('');
  const [hiddenSets, setHiddenSets] = useState<SetKey[]>([]);
  const [chips, setChips] = useState<Filters>(EMPTY_FILTERS);

  const setOrder = useMemo(() => entries.map((e) => e.key), [entries]);
  const all = useMemo(
    () => (owned ? buildBulkRows(owned, library, sets, setOrder) : []),
    [owned, library, sets, setOrder],
  );
  const [byValue, setByValue] = useState(false);
  const [minText, setMinText] = useState('');
  const minValue = Math.max(0, Number(minText) || 0);
  const filtered = filterBulkRows(all, { hiddenSets, query, chips, minValue });
  const rows = byValue ? sortByValue(filtered) : filtered;
  const copies = rows.reduce((sum, row) => sum + row.boxCount, 0);
  const worth = totalValue(rows);
  // The offload question is about the cards worth trading for, so they get their own total.
  const rareWorth = totalValue(
    rows.filter((row) => row.rarity === 'Rare' || row.rarity === 'Legendary'),
  );
  const sections = groupBulkRows(rows);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const toggle = (key: BulkSectionKey) => {
    const next = new Set(collapsed);
    if (!next.delete(key)) next.add(key);
    writeCollapsed(next);
    setCollapsed(next);
  };
  const setsInBox = new Set(all.map((row) => row.setKey));
  const toggleSet = (key: SetKey) =>
    setHiddenSets((current) =>
      current.includes(key) ? current.filter((k) => k !== key) : [...current, key],
    );
  /** The sets the panel offers: the ones with something in the box. */
  const boxSets = entries.filter((entry) => setsInBox.has(entry.key));
  const allHidden = boxSets.length > 0 && boxSets.every((entry) => hiddenSets.includes(entry.key));
  const [removing, setRemoving] = useState<BulkRow | null>(null);
  // Fed the rows as shown, after every filter, so check-all means "all you can see".
  const selection = useBulkSelection(rows);

  return (
    <div className={styles.page}>
      <InventorySubnav current="bulk" />
      <div className={styles.toolbar}>
        <label className={styles.search}>
          <span className="visually-hidden">Search the bulk box</span>
          <input
            type="search"
            value={query}
            placeholder="Search name or number…"
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <label className={styles.minValue}>
          <span className="visually-hidden">Only cards worth at least</span>
          <span aria-hidden="true">≥ $</span>
          <input
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            value={minText}
            placeholder="Min"
            onChange={(event) => setMinText(event.target.value)}
          />
        </label>
        <label className={styles.sortToggle}>
          <input
            type="checkbox"
            checked={byValue}
            onChange={(event) => setByValue(event.target.checked)}
          />
          Dearest first
        </label>
      </div>

      <FilterBar
        filters={chips}
        onChange={setChips}
        omit={['status', 'name']}
        extra={{
          active: hiddenSets.filter((key) => setsInBox.has(key)).length,
          onClear: () => setHiddenSets([]),
          groups: boxSets.length > 1 && (
            <FilterGroup label="Sets">
              {boxSets.map((entry) => (
                <FilterChip
                  key={entry.key}
                  pressed={!hiddenSets.includes(entry.key)}
                  title={entry.label}
                  style={chipColor(entry.key)}
                  onClick={() => toggleSet(entry.key)}
                >
                  {entry.key}
                </FilterChip>
              ))}
              <FilterChip
                onClick={() => setHiddenSets(allHidden ? [] : boxSets.map((entry) => entry.key))}
              >
                {allHidden ? 'Show all sets' : 'Hide all sets'}
              </FilterChip>
            </FilterGroup>
          ),
        }}
      />

      {owned === undefined ? (
        <Loader label="Opening the bulk box" />
      ) : (
        <p className={styles.summary} role="status">
          {`${copies} ${copies === 1 ? 'copy' : 'copies'} of ${rows.length} ${
            rows.length === 1 ? 'card' : 'cards'
          } in the bulk box${hiddenSets.length > 0 || query || minValue || hasActiveFilters(chips) ? ' match' : ''}.`}
          {rows.length > 0 && (
            <>
              {' '}
              Worth about {formatUsd(worth.value)}
              {rareWorth.value > 0 && <>, {formatUsd(rareWorth.value)} of it Rare or Legendary</>}
              {worth.unpriced > 0 && (
                <>
                  {' '}
                  ({worth.unpriced} {worth.unpriced === 1 ? 'copy has' : 'copies have'} no price)
                </>
              )}
              .
            </>
          )}
        </p>
      )}

      {owned !== undefined && all.length > 0 && allHidden && (
        <p className={styles.empty}>All sets are hidden. Turn one on in Filters to see the box.</p>
      )}

      {owned !== undefined && all.length === 0 && (
        <p className={styles.empty}>
          Nothing in the bulk box yet. Copies go here when a scan finds their binder pocket full, or
          a better printing bumps them out of it.
        </p>
      )}

      {rows.length > 0 && (
        <div className={styles.scroller}>
          <table className={styles.table} aria-label="Bulk box">
            <thead>
              <tr>
                {!readOnly && (
                  <th scope="col" className={styles.pick}>
                    <SelectBox
                      state={selection.stateOf(rows)}
                      label={`Select all ${rows.length} ${rows.length === 1 ? 'card' : 'cards'} shown`}
                      disabled={!rows.some(isSelectable)}
                      onChange={() => selection.toggleAll(rows)}
                    />
                  </th>
                )}
                <th scope="col" className={styles.where}>
                  Card
                </th>
                <th scope="col" className={styles.aspectCol}>
                  <span className="visually-hidden">Aspect</span>
                </th>
                <th scope="col" className={styles.rarityCol}>
                  <span className="visually-hidden">Rarity</span>
                </th>
                <th scope="col">Name</th>
                <th scope="col" className={styles.boxCol}>
                  In the box
                </th>
                <th scope="col" className={styles.decks} title="Bulk-box copies out in built decks">
                  In decks
                </th>
                <th
                  scope="col"
                  className={styles.value}
                  title="Market price of the copies in the box"
                >
                  Value
                </th>
              </tr>
            </thead>
            {sections.map((section) => {
              const open = !collapsed.has(section.key);
              /** Set when every card here has it, so the rows needn't each repeat it. */
              const sharedRarity = sectionRarity(section.key);
              const sectionCopies = section.rows.reduce((sum, row) => sum + row.boxCount, 0);
              return (
                <tbody key={section.key}>
                  <tr className={styles.sectionRow}>
                    <th scope="rowgroup" colSpan={readOnly ? 7 : 8}>
                      <div className={styles.sectionHead}>
                        {!readOnly && (
                          <SelectBox
                            state={selection.stateOf(section.rows)}
                            label={`Select every card in ${section.label}`}
                            disabled={!section.rows.some(isSelectable)}
                            onChange={() => selection.toggleAll(section.rows)}
                          />
                        )}
                        <button
                          type="button"
                          className={styles.sectionToggle}
                          aria-expanded={open}
                          onClick={() => toggle(section.key)}
                        >
                          <span className={styles.chevron} aria-hidden="true" />
                          {sharedRarity && <RarityBadge rarity={sharedRarity} />}
                          {section.label}
                          <span className={styles.sectionCount}>
                            {section.rows.length} {section.rows.length === 1 ? 'card' : 'cards'} ·{' '}
                            {sectionCopies} {sectionCopies === 1 ? 'copy' : 'copies'} ·{' '}
                            {formatUsd(totalValue(section.rows).value)}
                          </span>
                        </button>
                      </div>
                    </th>
                  </tr>
                  {open &&
                    section.rows.map((row) => (
                      <tr
                        key={rowId(row)}
                        className={selection.selected.has(rowId(row)) ? styles.picked : undefined}
                      >
                        {!readOnly && (
                          <td className={styles.pick}>
                            <SelectBox
                              state={selection.selected.has(rowId(row))}
                              label={`Select ${row.name}`}
                              disabled={!isSelectable(row)}
                              onChange={() => selection.toggle(rowId(row))}
                            />
                          </td>
                        )}
                        <td className={styles.where}>
                          {row.setKey} #{row.base}
                        </td>
                        <td className={styles.aspectCol}>
                          <AspectIcons className={styles.aspects} aspects={row.aspects} />
                        </td>
                        <td className={styles.rarityCol}>
                          {!sharedRarity && (
                            <RarityBadge rarity={row.rarity} title={row.rarity}>
                              <span className="visually-hidden">{row.rarity}</span>
                            </RarityBadge>
                          )}
                        </td>
                        <td className={styles.name}>
                          <InventoryLink
                            target={{
                              place: 'set',
                              setKey: row.setKey,
                              view: 'list',
                              card: row.base,
                            }}
                          >
                            {row.name}
                          </InventoryLink>
                          {row.subtitle && <span className={styles.subtitle}>{row.subtitle}</span>}
                          <span className={styles.narrowWhere}>
                            {row.setKey} #{row.base}
                          </span>
                        </td>
                        <td className={styles.boxCol}>
                          <div className={styles.boxCell}>
                            <span>
                              <span className={styles.count}>{row.boxCount}</span>
                              {row.boxCount > 0 && (
                                <span className={styles.printings}>
                                  {printingsLabel(row.inBox)}
                                </span>
                              )}
                            </span>
                            {!readOnly && row.boxCount > 0 && (
                              <button
                                type="button"
                                className={styles.remove}
                                title="Remove from the bulk box (sold, traded, given away)"
                                aria-label={`Remove ${row.name} from the bulk box`}
                                onClick={() => setRemoving(row)}
                              >
                                −
                              </button>
                            )}
                          </div>
                        </td>
                        <td className={styles.decks}>{row.inDecks || ''}</td>
                        <td className={styles.value}>
                          {row.unpriced >= row.boxCount ? '—' : formatUsd(row.value)}
                          {row.unpriced > 0 && row.unpriced < row.boxCount && (
                            <span className={styles.printings}>{row.unpriced} unpriced</span>
                          )}
                        </td>
                      </tr>
                    ))}
                </tbody>
              );
            })}
          </table>
        </div>
      )}

      {!readOnly && <BulkSelectionBar selection={selection} />}

      {removing && (
        <RemoveFromBulkDialog
          key={`${removing.setKey}:${removing.base}`}
          row={removing}
          onClose={() => setRemoving(null)}
        />
      )}
    </div>
  );
}
