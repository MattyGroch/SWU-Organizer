import { db, printingId, type SwuDatabase } from '~/data/db';
import { readPocket } from '~/data/pocket';
import { createUnhousedStack, type ScanEntry } from '~/data/stacks';
import type { LoadedSet } from '~/domain/catalog';
import { addVariants, pocketRoom, quotaForCard, subtractVariants } from '~/domain/ownership';
import type { SetKey } from '~/domain/types';
import { stackEntry } from '~/features/scan/usePlaceScan';

/**
 * What "Put all away" starts: a walk-through for the cards that are owned but have no home,
 * the same one a scanned stack gets. Each copy's fate is found as the scanner finds it,
 * against the binder pocket as the copies before it leave it.
 *
 * Copies already in a waiting stack (a scan added to the collection, not yet walked) have
 * their own walk-through and are left to it. Returns the new stack's id; or, when every
 * unhoused copy is already in a stack, that stack's; or null when there is nothing to put
 * away.
 */
export async function startUnhousedWalk(
  sets: ReadonlyMap<SetKey, LoadedSet>,
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<string | null> {
  const covered = new Map<string, number>();
  let firstStack: string | undefined;
  for (const stack of await database.stacks.orderBy('createdAt').toArray()) {
    for (const card of await database.stackCards.where('stackId').equals(stack.id).toArray()) {
      if (card.fate === 'unsure') continue;
      const key = printingId(card.setKey, card.num);
      covered.set(key, (covered.get(key) ?? 0) + 1);
      firstStack ??= stack.id;
    }
  }

  const waiting = (await database.owned.toArray())
    .filter((row) => (row.unhoused ?? 0) > 0)
    .sort(
      (a, b) => a.setKey.localeCompare(b.setKey) || a.base - b.base || a.num.localeCompare(b.num),
    );
  const entries: ScanEntry[] = [];
  const pockets = new Map<string, Awaited<ReturnType<typeof readPocket>>['pocket']>();
  const fixeds = new Map<string, Awaited<ReturnType<typeof readPocket>>['fixed']>();
  for (const row of waiting) {
    const copies = Math.min(row.unhoused ?? 0, row.count) - (covered.get(row.id) ?? 0);
    if (copies <= 0) continue;
    const key = `${row.setKey}:${row.base}`;
    const read = pockets.has(key) ? undefined : await readPocket(database, row.setKey, row.base);
    let pocket = pockets.get(key) ?? read!.pocket;
    const fixed = fixeds.get(key) ?? read?.fixed ?? {};
    fixeds.set(key, fixed);
    const set = sets.get(row.setKey);
    const card = set?.cardsByBase.get(row.base);
    const quota = card ? quotaForCard(card) : Infinity;
    for (let i = 0; i < copies; i++) {
      const room = pocketRoom(pocket, quota, row.variant, fixed);
      const printing = { setKey: row.setKey, base: row.base, num: row.num, variant: row.variant };
      entries.push(stackEntry({ chosen: printing, question: null, room }, set));
      if (room.kind === 'upgrade') {
        pocket = subtractVariants(pocket, { [room.replaces]: 1 });
        pocket = addVariants(pocket, { [row.variant]: 1 });
      } else if (room.kind === 'room') {
        pocket = addVariants(pocket, { [row.variant]: 1 });
      }
    }
    pockets.set(key, pocket);
  }
  if (entries.length === 0) return firstStack ?? null;
  return createUnhousedStack(entries, { database, now });
}
