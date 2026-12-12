import type { VariantSlug } from '~/domain/catalog';
import type { SetKey } from '~/domain/types';

import { notifyInventoryChanged } from './changes';
import { db, emptyOwnedRow, printingId, type OwnedPrinting, type SwuDatabase } from './db';
import type { CardSnapshot } from './pocket';
import { labelled } from './changeLog';

export type PromoAssignment = { changed: boolean; before: CardSnapshot };

/**
 * Says which promo version each copy of a card is: `counts` is how many of the card's
 * copies of `variant` are each exact promo number, and must add up to what is owned.
 * Every copy keeps its home. Unhoused copies stay unhoused, bulk copies stay in the box
 * and the rest stay put, so binder pockets, decks and the bulk box are untouched. Where a
 * row keeps fewer copies than it had, the home marks stay on that row as far as they fit,
 * and the leftovers move to whichever row gained copies.
 *
 * All the card's copies of the variant are marked confirmed, so the promo check stops
 * asking about them. `changed` is false, with nothing written, when `counts` doesn't add
 * up or names a number outside `options`. `before` undoes it.
 */
async function assignPromoCopiesImpl(
  setKey: SetKey,
  base: number,
  variant: VariantSlug,
  counts: Readonly<Record<string, number>>,
  /** The promo numbers this card has for `variant`: the only ones a copy can become. */
  options: readonly string[],
  database: SwuDatabase = db,
  now = Date.now(),
): Promise<PromoAssignment> {
  const result = await database.transaction('rw', database.owned, async () => {
    const rows = await database.owned.where({ setKey, base }).toArray();
    const before = { setKey, base, rows };
    const group = rows.filter((r) => r.variant === variant && r.count > 0);
    const total = group.reduce((sum, r) => sum + r.count, 0);
    const wanted = Object.entries(counts).filter(([, n]) => n > 0);
    const sum = wanted.reduce((acc, [, n]) => acc + n, 0);
    if (total === 0 || sum !== total || wanted.some(([, n]) => !Number.isInteger(n))) {
      return { changed: false, before };
    }
    // A number the card doesn't have for this variant would invent a printing.
    if (wanted.some(([num]) => !options.includes(num))) return { changed: false, before };

    const targets = new Map<string, OwnedPrinting>();
    for (const [num] of wanted) {
      const old = rows.find((r) => r.id === printingId(setKey, num));
      targets.set(num, old ?? emptyOwnedRow(setKey, base, { num, variant }));
    }
    // Each target keeps the home marks it already had, up to its new count; what is left
    // over goes to targets with room, bulk copies before unhoused ones.
    const keep = new Map<string, { bulk: number; unhoused: number }>();
    let spareBulk = 0;
    let spareLoose = 0;
    for (const row of group) {
      const bulk = Math.min(row.bulk ?? 0, row.count);
      const loose = Math.min(row.unhoused ?? 0, row.count - bulk);
      const next = counts[row.num] ?? 0;
      const keptBulk = Math.min(bulk, next);
      const keptLoose = Math.min(loose, next - keptBulk);
      keep.set(row.num, { bulk: keptBulk, unhoused: keptLoose });
      spareBulk += bulk - keptBulk;
      spareLoose += loose - keptLoose;
    }
    for (const [num] of wanted) {
      const mine = keep.get(num) ?? { bulk: 0, unhoused: 0 };
      const room = (counts[num] ?? 0) - mine.bulk - mine.unhoused;
      const addBulk = Math.min(room, spareBulk);
      const addLoose = Math.min(room - addBulk, spareLoose);
      spareBulk -= addBulk;
      spareLoose -= addLoose;
      keep.set(num, { bulk: mine.bulk + addBulk, unhoused: mine.unhoused + addLoose });
    }

    for (const row of group) {
      if (!((counts[row.num] ?? 0) > 0)) await database.owned.delete(row.id);
    }
    await database.owned.bulkPut(
      wanted.map(([num, count]) => {
        const row = targets.get(num)!;
        const { bulk, unhoused } = keep.get(num)!;
        const { bulk: _b, unhoused: _u, checked: _c, ...rest } = row;
        return {
          ...rest,
          count,
          ...(bulk > 0 && { bulk }),
          ...(unhoused > 0 && { unhoused }),
          checked: true as const,
          updatedAt: now,
        };
      }),
    );
    return { changed: true, before };
  });
  if (result.changed) notifyInventoryChanged(setKey);
  return result;
}

// Writes made by these are logged under their label (see `changeLog.ts`).
export const assignPromoCopies = labelled('Promo check', assignPromoCopiesImpl);
