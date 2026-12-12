import type { VariantSlug } from './catalog';
import { pocketRoom, type VariantCounts } from './ownership';

/**
 * Where a run of unhoused copies of one printing should go, by the rule Intake and put-away
 * use: the binder pocket while it has room, a better printing in place of the pocket's
 * weakest (which moves to the bulk box), otherwise the bulk box.
 */
export type HomePlan = {
  /** Copies that go to the binder pocket. */
  binder: number;
  /** Copies that go to the bulk box. */
  bulk: number;
  /** Printings that move from the pocket to the bulk box to make room, one per copy. */
  bumped: VariantSlug[];
};

/**
 * Plans `count` copies of `variant` one at a time, each judged against the pocket as the
 * copies before it left it, so three copies into a pocket with one free slot make one
 * binder copy and two bulk. `pocket` is what is physically in the pocket now: it leaves
 * out the unhoused copies and anything out in decks. `force` sends every copy to bulk.
 */
export function planHome(
  pocket: VariantCounts,
  quota: number,
  variant: VariantSlug,
  count: number,
  force?: 'bulk',
  /** Pocket copies kept out of decks: never the one a better printing displaces. */
  fixed: VariantCounts = {},
): HomePlan {
  const plan: HomePlan = { binder: 0, bulk: 0, bumped: [] };
  const inPocket: VariantCounts = { ...pocket };
  for (let i = 0; i < count; i++) {
    const room = force ? ({ kind: 'full' } as const) : pocketRoom(inPocket, quota, variant, fixed);
    if (room.kind === 'full') {
      plan.bulk += 1;
      continue;
    }
    inPocket[variant] = (inPocket[variant] ?? 0) + 1;
    plan.binder += 1;
    if (room.kind === 'upgrade') {
      inPocket[room.replaces] = (inPocket[room.replaces] ?? 0) - 1;
      plan.bumped.push(room.replaces);
    }
  }
  return plan;
}
