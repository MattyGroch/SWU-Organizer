import type { LoadedSet } from '~/domain/catalog';
import {
  BULK_KEY_SUFFIX,
  CHECKED_KEY_SUFFIX,
  KEEPOUT_KEY_SUFFIX,
  UNHOUSED_KEY_SUFFIX,
} from '~/domain/ownership';
import { mergeInventory } from '~/domain/syncMerge';
import type { SetKey } from '~/domain/types';

import { onInventoryChanged } from '../changes';
import { db, printingId, type OwnedPrinting, type SwuDatabase } from '../db';
import { createSyncEngine, makeBroadcastPort, type SyncEngine } from './engine';
import { labelled } from '../changeLog';

/**
 * Inventory sync adapter.
 *
 * The wire format is `{ printingNumber: count }`, the `Record<string, number>` the server
 * accepts. Pulled payloads are resolved back through the catalog.
 *
 * Copies in the bulk box ride along under their own key, "059@bulk", so a merge treats
 * them like any other count. Copies with no home yet do the same under "059@unhoused", and
 * a confirmed promo carries "P25-95@checked" and a printing kept out of decks "P25-95@keepout".
 */

export type InventoryPayload = Record<string, number>;

export async function snapshotSet(
  setKey: SetKey,
  database: SwuDatabase = db,
): Promise<InventoryPayload> {
  const rows = await database.owned.where('setKey').equals(setKey).toArray();
  const payload: InventoryPayload = {};
  for (const row of rows) {
    payload[row.num] = row.count;
    if (row.bulk) payload[row.num + BULK_KEY_SUFFIX] = row.bulk;
    if (row.unhoused) payload[row.num + UNHOUSED_KEY_SUFFIX] = row.unhoused;
    if (row.checked) payload[row.num + CHECKED_KEY_SUFFIX] = 1;
    if (row.keepOut) payload[row.num + KEEPOUT_KEY_SUFFIX] = 1;
  }
  return payload;
}

/**
 * Turns a server payload into the rows it stands for, without storing them.
 *
 * Each key is an exact printing number, promo numbers included. Printings this catalog does
 * not know come back in `unknown`.
 */
export function payloadToOwned(
  setKey: SetKey,
  payload: InventoryPayload,
  set: LoadedSet,
  now = Date.now(),
): { rows: OwnedPrinting[]; unknown: string[] } {
  const byNum = new Map<string, OwnedPrinting>();
  const unknown: string[] = [];
  for (const [num, rawCount] of Object.entries(payload)) {
    if (
      num.endsWith(BULK_KEY_SUFFIX) ||
      num.endsWith(UNHOUSED_KEY_SUFFIX) ||
      num.endsWith(CHECKED_KEY_SUFFIX) ||
      num.endsWith(KEEPOUT_KEY_SUFFIX)
    ) {
      continue;
    }
    const count = Number(rawCount);
    if (!Number.isFinite(count) || count <= 0) continue;

    const base = set.baseByPrinting.get(num);
    // Each promo number is its own printing, so a row stays under the number it was
    // recorded with rather than collapsing onto the promo's first number.
    const printing =
      base === undefined ? undefined : set.exactByBase.get(base)?.find((p) => p.num === num);
    if (base === undefined || !printing) {
      unknown.push(num);
      continue;
    }

    // Two devices' merged edits can leave more in bulk than owned; the total wins.
    const bulk = Math.min(Number(payload[num + BULK_KEY_SUFFIX]) || 0, count);
    const loose = Math.min(Number(payload[num + UNHOUSED_KEY_SUFFIX]) || 0, count - bulk);
    const seen = byNum.get(printing.num);
    const total = (seen?.count ?? 0) + count;
    const totalBulk = (seen?.bulk ?? 0) + bulk;
    const totalLoose = (seen?.unhoused ?? 0) + loose;
    byNum.set(printing.num, {
      id: printingId(setKey, printing.num),
      setKey,
      base,
      num: printing.num,
      variant: printing.variant,
      count: total,
      ...(totalBulk > 0 && { bulk: totalBulk }),
      ...(totalLoose > 0 && { unhoused: totalLoose }),
      ...(Number(payload[num + CHECKED_KEY_SUFFIX]) > 0 && { checked: true as const }),
      ...(Number(payload[num + KEEPOUT_KEY_SUFFIX]) > 0 && { keepOut: true as const }),
      updatedAt: now,
    });
  }
  return { rows: [...byNum.values()], unknown };
}

/**
 * Writes a server payload into the local database, replacing that set.
 *
 * Throws rather than store part of the payload: when the set's catalog is not loaded, or
 * a printing is one this catalog does not know (another device on a newer catalog). The
 * sync engine then leaves this device at its old version, so its next write merges with
 * the server's copy instead of replacing it with one missing those cards.
 */
async function applyInventoryPayloadImpl(
  setKey: SetKey,
  payload: InventoryPayload,
  set: LoadedSet | undefined,
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<number> {
  if (!set) throw new Error(`Cannot apply ${setKey}: its catalog is not loaded.`);

  const { rows, unknown } = payloadToOwned(setKey, payload, set, now);
  if (unknown.length) {
    throw new Error(`Cannot apply ${setKey}: unknown printings ${unknown.join(', ')}.`);
  }

  await database.transaction('rw', database.owned, async () => {
    await database.owned.where('setKey').equals(setKey).delete();
    if (rows.length) await database.owned.bulkPut(rows);
  });

  return rows.length;
}

export type InventorySyncDeps = {
  /** Resolves a set's catalog, needed to turn wire keys back into printings. */
  getSet: (setKey: SetKey) => LoadedSet | undefined;
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  fetchFn?: typeof fetch;
  database?: SwuDatabase;
};

export function createInventorySync(deps: InventorySyncDeps): SyncEngine<InventoryPayload> & {
  start: () => () => void;
} {
  const database = deps.database ?? db;

  const engine = createSyncEngine<InventoryPayload>({
    name: 'inventory',
    recordUrl: (key) => `/api/inventories/${encodeURIComponent(key)}`,
    storage: deps.storage ?? localStorage,
    fetch: deps.fetchFn ?? ((input, init) => fetch(input, init)),
    broadcast: makeBroadcastPort<InventoryPayload>('inventory'),
    isOnline: () => (typeof navigator === 'undefined' ? true : navigator.onLine),
    onApply: async (key, data) => {
      await applyInventoryPayload(key, data, deps.getSet(key), database);
    },
    // Edits to the same set on two devices both survive, printing by printing.
    merge: mergeInventory,
  });

  return {
    ...engine,
    /** Subscribes to local writes; returns an unsubscribe. */
    start() {
      return onInventoryChanged((setKey) => {
        void snapshotSet(setKey, database).then((payload) => engine.queue(setKey, payload));
      });
    },
  };
}

// Writes made by these are logged under their label (see `changeLog.ts`).
export const applyInventoryPayload = labelled(
  'Sync from another device',
  applyInventoryPayloadImpl,
);
