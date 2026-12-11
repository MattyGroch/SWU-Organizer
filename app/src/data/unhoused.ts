import { cardKey, adjustInBox, deckHoldings, type HomeLookup } from '~/domain/deckBuild';
import type { VariantSlug } from '~/domain/catalog';
import { withoutPrecons, withPrecons } from '~/domain/decks';
import { planHome, type HomePlan } from '~/domain/homePlan';
import { NO_HOMES, subtractHomes } from '~/domain/ownership';
import type { PreconCatalogEntry } from '~/domain/precons';
import type { SetKey } from '~/domain/types';

import { notifyDeckLibraryChanged, notifyInventoryChanged } from './changes';
import { readDeckLibrary, writeDeckLibraryQuietly } from './deckLibrary';
import { db, emptyOwnedRow, printingId, type OwnedPrinting, type SwuDatabase } from './db';
import { readPocket, type CardSnapshot } from './pocket';

/**
 * Unhoused copies: owned, but in no binder pocket, bulk box or deck until put away.
 *
 * They arise when a card leaves a deck by the minus button (and, in later changes, when it
 * leaves a binder or comes in through Intake). `count` never changes here: an unhoused copy
 * is still owned, it just has no home yet.
 */

const without = <T extends object, K extends keyof T>(row: T, key: K): Omit<T, K> => {
  const { [key]: _dropped, ...rest } = row;
  return rest;
};

/** `row` with `bulk` and `unhoused` set to these counts, leaving either out when zero. */
function withPlaces(
  row: OwnedPrinting,
  bulk: number,
  unhoused: number,
  now: number,
): OwnedPrinting {
  const base = without(without(row, 'bulk'), 'unhoused');
  return {
    ...base,
    ...(bulk > 0 && { bulk }),
    ...(unhoused > 0 && { unhoused }),
    updatedAt: now,
  };
}

const binderPart = (row: OwnedPrinting) =>
  row.count - Math.min(row.bulk ?? 0, row.count) - Math.min(row.unhoused ?? 0, row.count);

/**
 * Takes one copy out of a built deck's box, as the minus button does. The copy is not sent
 * back to the binder or the bulk box: it stays owned and becomes unhoused, to be put away
 * from Intake. A copy borrowed from a precon still goes back to its precon, and a copy the
 * collection has no record of owning has nothing to unhouse.
 *
 * Returns whether a copy became unhoused.
 */
export async function removeFromBox(
  deckId: string,
  setKey: SetKey,
  baseNumber: number,
  max: number,
  homes: HomeLookup,
  precons: PreconCatalogEntry[] = [],
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<boolean> {
  let unhoused = false;
  await database.transaction('rw', database.owned, database.deckLibrary, async () => {
    const library = withPrecons(await readDeckLibrary(database), precons);
    const key = cardKey(setKey, baseNumber);
    const before = deckHoldings(library).get(deckId)?.get(key) ?? NO_HOMES;
    const next = adjustInBox(
      library,
      deckId,
      setKey,
      baseNumber,
      -1,
      max,
      homes,
      new Date(now).toISOString(),
    );
    const gone = subtractHomes(before, deckHoldings(next).get(deckId)?.get(key) ?? NO_HOMES);
    await writeDeckLibraryQuietly(withoutPrecons(next), database, now);

    const fromBulk = (Object.entries(gone.bulk) as Array<[VariantSlug, number]>).find(
      ([, n]) => n > 0,
    );
    const fromBinder = (Object.entries(gone.binder) as Array<[VariantSlug, number]>).find(
      ([, n]) => n > 0,
    );
    const left = fromBulk ?? fromBinder;
    if (!left) return;
    const [variant] = left;

    const rows = await database.owned.where({ setKey, base: baseNumber }).toArray();
    const row = fromBulk
      ? rows.find((r) => r.variant === variant && (r.bulk ?? 0) > 0)
      : rows.find((r) => r.variant === variant && binderPart(r) > 0);
    if (!row) return;
    const bulk = Math.min(row.bulk ?? 0, row.count) - (fromBulk ? 1 : 0);
    await database.owned.put(withPlaces(row, bulk, (row.unhoused ?? 0) + 1, now));
    unhoused = true;
  });
  notifyDeckLibraryChanged();
  if (unhoused) notifyInventoryChanged(setKey);
  return unhoused;
}

/**
 * A copy that has arrived but has no home yet: owned, unhoused. For a scanned card found
 * after its batch was already added (see the put-away corrections).
 */
export async function addUnhousedCopy(
  item: Pick<OwnedPrinting, 'setKey' | 'base' | 'num' | 'variant'>,
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<void> {
  await database.transaction('rw', database.owned, async () => {
    const id = printingId(item.setKey, item.num);
    const row = (await database.owned.get(id)) ?? emptyOwnedRow(item.setKey, item.base, item);
    await database.owned.put({
      ...row,
      count: row.count + 1,
      unhoused: (row.unhoused ?? 0) + 1,
      updatedAt: now,
    });
  });
  notifyInventoryChanged(item.setKey);
}

/** What `houseCopies` did, in copies. */
export type Housed = { binder: number; bulk: number };

/**
 * Puts away a stack's own cards: for each printing, only as many unhoused copies as the
 * stack holds, so other unhoused copies (a card taken out of a deck) wait their turn.
 * One printing at a time, each planned after the one before is filed.
 */
export async function houseCopies(
  cards: ReadonlyArray<Pick<OwnedPrinting, 'setKey' | 'base' | 'num' | 'variant'>>,
  quotaOf: (setKey: SetKey, base: number) => number,
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<Housed> {
  const counts = new Map<string, { item: (typeof cards)[number]; copies: number }>();
  for (const card of cards) {
    const key = printingId(card.setKey, card.num);
    const entry = counts.get(key) ?? { item: card, copies: 0 };
    entry.copies += 1;
    counts.set(key, entry);
  }
  const housed: Housed = { binder: 0, bulk: 0 };
  for (const { item, copies } of counts.values()) {
    const result = await putAway(
      item,
      quotaOf(item.setKey, item.base),
      undefined,
      database,
      now,
      copies,
    );
    if (!result) continue;
    housed.binder += result.binder;
    housed.bulk += result.bulk + result.bumped.length;
  }
  return housed;
}

export type Unhoused = { moved: number; before: CardSnapshot };

/**
 * Takes copies out of a card's binder pocket without dropping them: still owned, now in no
 * home (they wait on Intake to be put away). One copy of `variant`, or with `variant` left
 * out every copy in the pocket. Bulk and deck copies stay where they are. Returns how many
 * moved, with the card as it was for undo; `moved` is 0, changing nothing, when the pocket
 * has none.
 */
export async function unhouseFromPocket(
  setKey: SetKey,
  base: number,
  variant?: VariantSlug,
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<Unhoused> {
  const result = await database.transaction(
    'rw',
    database.owned,
    database.deckLibrary,
    async (): Promise<Unhoused> => {
      const { rows, pocket } = await readPocket(database, setKey, base);
      let moved = 0;
      for (const row of rows) {
        if (variant && row.variant !== variant) continue;
        const take = variant
          ? Math.min(1, pocket[row.variant] ?? 0)
          : Math.min(pocket[row.variant] ?? 0, row.count);
        if (take <= 0) continue;
        moved += take;
        await database.owned.put(
          withPlaces(row, Math.min(row.bulk ?? 0, row.count), (row.unhoused ?? 0) + take, now),
        );
      }
      return { moved, before: { setKey, base, rows } };
    },
  );
  if (result.moved) notifyInventoryChanged(setKey);
  return result;
}

export type Retagged = { moved: number; before: CardSnapshot };

/**
 * Says a copy is a different promo than it was recorded as: moves one copy from one exact
 * printing to another of the same card and variant (`P25-95` to `G25-2`). The copy keeps
 * its home: an unhoused copy stays unhoused, a bulk-box copy stays in the box, and one in
 * the binder or a deck stays there. `moved` is 0, changing nothing, when the copy isn't
 * there or the two aren't the same card and variant. `before` undoes it.
 */
export async function retagCopy(
  from: Pick<OwnedPrinting, 'setKey' | 'base' | 'num' | 'variant'>,
  to: Pick<OwnedPrinting, 'num' | 'variant'>,
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<Retagged> {
  const result = await database.transaction('rw', database.owned, async (): Promise<Retagged> => {
    const rows = await database.owned.where({ setKey: from.setKey, base: from.base }).toArray();
    const before = { setKey: from.setKey, base: from.base, rows };
    const source = rows.find((r) => r.id === printingId(from.setKey, from.num));
    if (!source || source.count < 1 || to.variant !== source.variant || to.num === from.num) {
      return { moved: 0, before };
    }
    const target =
      rows.find((r) => r.id === printingId(from.setKey, to.num)) ??
      emptyOwnedRow(from.setKey, from.base, to);

    const loose = Math.min(source.unhoused ?? 0, source.count);
    const inBulk = Math.min(source.bulk ?? 0, source.count - loose);
    const home = loose > 0 ? 'unhoused' : inBulk > 0 ? 'bulk' : 'binder';
    const shift = (row: OwnedPrinting, sign: 1 | -1): OwnedPrinting => ({
      ...withPlaces(
        row,
        Math.min(row.bulk ?? 0, row.count) + (home === 'bulk' ? sign : 0),
        Math.min(row.unhoused ?? 0, row.count) + (home === 'unhoused' ? sign : 0),
        now,
      ),
      count: row.count + sign,
    });
    const leaving = shift(source, -1);
    if (leaving.count === 0) await database.owned.delete(source.id);
    else await database.owned.put(leaving);
    await database.owned.put(shift(target, 1));
    return { moved: 1, before };
  });
  if (result.moved) notifyInventoryChanged(from.setKey);
  return result;
}

export type Dropped = { removed: number; before: CardSnapshot };

/**
 * Takes unhoused copies out of the collection altogether: for cards added by mistake, or a
 * miscount, that were never filed anywhere. Drops `n` copies of the printing (all of its
 * unhoused copies by default), never more than are unhoused, and deletes the row if none
 * are left. Returns null, changing nothing, when no copy is unhoused. `before` undoes it.
 */
export async function dropUnhoused(
  item: Pick<OwnedPrinting, 'setKey' | 'base' | 'num'>,
  n: number = Infinity,
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<Dropped | null> {
  const result = await database.transaction(
    'rw',
    database.owned,
    database.deckLibrary,
    async () => {
      const { rows } = await readPocket(database, item.setKey, item.base);
      const row = rows.find((r) => r.id === printingId(item.setKey, item.num));
      const unhoused = Math.min(row?.unhoused ?? 0, row?.count ?? 0);
      if (!row || unhoused <= 0 || n <= 0) return null;
      const removed = Math.min(n, unhoused);
      const count = row.count - removed;
      if (count === 0) await database.owned.delete(row.id);
      else {
        await database.owned.put({
          ...withPlaces(row, Math.min(row.bulk ?? 0, count), unhoused - removed, now),
          count,
        });
      }
      return { removed, before: { setKey: item.setKey, base: item.base, rows } };
    },
  );
  if (result) notifyInventoryChanged(item.setKey);
  return result;
}

export type PutAway = HomePlan & { before: CardSnapshot };

/** The plan for one unhoused printing as things stand: what `putAway` would do. */
export async function planPutAway(
  item: Pick<OwnedPrinting, 'setKey' | 'base' | 'num' | 'variant'>,
  quota: number,
  force?: 'bulk',
  database: SwuDatabase = db,
): Promise<HomePlan | null> {
  const { rows, pocket } = await readPocket(database, item.setKey, item.base);
  const row = rows.find((r) => r.id === printingId(item.setKey, item.num));
  if (!row?.unhoused) return null;
  return planHome(pocket, quota, item.variant, row.unhoused, force);
}

/**
 * Puts every unhoused copy of one printing away by the pocket rules (or all to the bulk
 * box with `force`). A copy that goes to the binder just stops being unhoused; one that
 * goes to bulk joins the bulk count; a weaker copy bumped by a better one moves to bulk.
 * Returns null, changing nothing, when no copy is unhoused. `before` undoes it. With
 * `copies`, only that many are put away and the rest stay unhoused.
 */
export async function putAway(
  item: Pick<OwnedPrinting, 'setKey' | 'base' | 'num' | 'variant'>,
  quota: number,
  force?: 'bulk',
  database: SwuDatabase = db,
  now = Date.now(),
  copies = Infinity,
): Promise<PutAway | null> {
  const result = await database.transaction(
    'rw',
    database.owned,
    database.deckLibrary,
    async (): Promise<PutAway | null> => {
      const { rows, pocket } = await readPocket(database, item.setKey, item.base);
      const row = rows.find((r) => r.id === printingId(item.setKey, item.num));
      if (!row?.unhoused) return null;
      const putting = Math.min(row.unhoused, copies);
      if (putting <= 0) return null;
      const plan = planHome(pocket, quota, item.variant, putting, force);

      const working = new Map(rows.map((r) => [r.id, { ...r }]));
      const mine = working.get(row.id)!;
      mine.bulk = Math.min(mine.bulk ?? 0, mine.count) + plan.bulk;
      mine.unhoused = row.unhoused - putting;
      for (const variant of plan.bumped) {
        const bumped = [...working.values()].find(
          (r) => r.variant === variant && binderPart(r) > 0,
        );
        if (bumped) bumped.bulk = Math.min(bumped.bulk ?? 0, bumped.count) + 1;
      }
      const changed = [...working.values()].filter((r) => {
        const was = rows.find((o) => o.id === r.id)!;
        return (r.bulk ?? 0) !== (was.bulk ?? 0) || (r.unhoused ?? 0) !== (was.unhoused ?? 0);
      });
      await database.owned.bulkPut(
        changed.map((r) => withPlaces(r, r.bulk ?? 0, r.unhoused ?? 0, now)),
      );
      return { ...plan, before: { setKey: item.setKey, base: item.base, rows } };
    },
  );
  if (result) notifyInventoryChanged(item.setKey);
  return result;
}
