import { cardKey, adjustInBox, deckHoldings, type HomeLookup } from '~/domain/deckBuild';
import type { VariantSlug } from '~/domain/catalog';
import { withoutPrecons, withPrecons } from '~/domain/decks';
import { planHome, type HomePlan } from '~/domain/homePlan';
import { NO_HOMES, subtractHomes } from '~/domain/ownership';
import type { PreconCatalogEntry } from '~/domain/precons';
import type { SetKey } from '~/domain/types';

import { notifyDeckLibraryChanged, notifyInventoryChanged } from './changes';
import { readDeckLibrary, writeDeckLibraryQuietly } from './deckLibrary';
import { db, printingId, type OwnedPrinting, type SwuDatabase } from './db';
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
 * Returns null, changing nothing, when no copy is unhoused. `before` undoes it.
 */
export async function putAway(
  item: Pick<OwnedPrinting, 'setKey' | 'base' | 'num' | 'variant'>,
  quota: number,
  force?: 'bulk',
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<PutAway | null> {
  const result = await database.transaction(
    'rw',
    database.owned,
    database.deckLibrary,
    async (): Promise<PutAway | null> => {
      const { rows, pocket } = await readPocket(database, item.setKey, item.base);
      const row = rows.find((r) => r.id === printingId(item.setKey, item.num));
      if (!row?.unhoused) return null;
      const plan = planHome(pocket, quota, item.variant, row.unhoused, force);

      const working = new Map(rows.map((r) => [r.id, { ...r }]));
      const mine = working.get(row.id)!;
      mine.bulk = Math.min(mine.bulk ?? 0, mine.count) + plan.bulk;
      mine.unhoused = 0;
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
