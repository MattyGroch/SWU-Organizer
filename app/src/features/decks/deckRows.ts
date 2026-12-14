import { cardKey, parseCardKey, requiredCounts, type OwnedLookup } from '~/domain/deckBuild';
import type { DeckCardRef, DeckContents } from '~/domain/deckContents';
import type { DeckRole, DeckLookupSet, DeckRowWithNeed } from '~/domain/decklist';
import { allCardRefs } from '~/domain/deckContents';
import {
  buildCardPool,
  checkDeckLegality,
  FORMAT_RULES,
  isLegalIn,
  rotatesOutSoon,
  type PremierRotation,
  type UpcomingRotation,
  type CardPool,
  type PlayFormat,
} from '~/domain/deckLegality';
import { deckFormat, type PreconLoan } from '~/domain/decks';
import { rotationWhen } from '~/ui/format';
import type { SetKey } from '~/domain/types';

export type { OwnedLookup };

function refToRow(
  ref: DeckCardRef,
  role: DeckRole,
  lookup: Map<SetKey, DeckLookupSet>,
  owned: OwnedLookup,
  /** Precon copies still to be counted; each row takes what it can use. */
  loaned: Map<string, number>,
  /** Copies sealed in owned precons; each row claims what it still needs. */
  sealed: Map<string, number>,
  /** Collection copies already counted for earlier rows: a card listed twice shares its copies. */
  claimed: Map<string, number>,
): DeckRowWithNeed | null {
  const card = lookup.get(ref.setKey)?.byNumber.get(ref.baseNumber);
  if (!card) return null;
  const key = cardKey(ref.setKey, ref.baseNumber);
  const inCollection = Math.max(0, owned(ref.setKey, ref.baseNumber) - (claimed.get(key) ?? 0));
  claimed.set(key, (claimed.get(key) ?? 0) + Math.min(ref.count, inCollection));
  // A copy borrowed from a precon is in this deck's box, though it is not in the collection.
  const borrowed = Math.min(loaned.get(key) ?? 0, Math.max(0, ref.count - inCollection));
  loaned.set(key, (loaned.get(key) ?? 0) - borrowed);
  const have = inCollection + borrowed;
  const price = Number(card.MarketPrice ?? 0);
  const needed = Math.max(0, ref.count - have);
  const inPrecon = Math.min(needed, sealed.get(key) ?? 0);
  sealed.set(key, (sealed.get(key) ?? 0) - inPrecon);
  return {
    role,
    count: ref.count,
    setKey: ref.setKey,
    baseNumber: ref.baseNumber,
    name: card.Name,
    subtitle: card.Subtitle,
    type: card.Type,
    arenas: card.Arenas,
    aspects: card.Aspects,
    cost: card.Cost,
    power: card.Power,
    hp: card.HP,
    rarity: card.Rarity,
    price,
    maxCopies: card.MaxCopies,
    text: card.Text,
    ambiguous: false,
    have,
    needed,
    rowCost: needed * price,
    ...(borrowed > 0 && { borrowed }),
    ...(inPrecon > 0 && { inPrecon }),
  };
}

/** Units by arena, then events and upgrades: the order a deck lists its cards in. */
export const CARD_GROUPS: Array<{
  label: string;
  test: (type: string | undefined, arenas: string[] | undefined) => boolean;
}> = [
  { label: 'Ground units', test: (type, arenas) => type === 'Unit' && !arenas?.includes('Space') },
  { label: 'Space units', test: (type, arenas) => type === 'Unit' && !!arenas?.includes('Space') },
  { label: 'Events', test: (type) => type === 'Event' },
  { label: 'Upgrades', test: (type) => type === 'Upgrade' },
];

/** A row's place in `CARD_GROUPS`; anything else comes after, as "Other". */
export function cardGroupIndex(type: string | undefined, arenas: string[] | undefined): number {
  const index = CARD_GROUPS.findIndex((g) => g.test(type, arenas));
  return index === -1 ? CARD_GROUPS.length : index;
}

export function cardGroupLabel(groupIndex: number): string {
  return CARD_GROUPS[groupIndex]?.label ?? 'Other';
}

const ROLE_ORDER: Record<DeckRole, number> = { leader: 0, base: 1, deck: 2, sideboard: 3 };

/**
 * Rows in deck order: leader, base, main deck, sideboard; within those, by group, then
 * cost and name. Each keeps its index into `rows`, for columns aligned with the input.
 */
export function orderDeckRows<
  Row extends Pick<DeckRowWithNeed, 'role' | 'type' | 'arenas' | 'cost' | 'name'>,
>(rows: Row[]): Array<{ row: Row; index: number; group: number }> {
  return rows
    .map((row, index) => ({ row, index, group: cardGroupIndex(row.type, row.arenas) }))
    .sort(
      (a, b) =>
        ROLE_ORDER[a.row.role] - ROLE_ORDER[b.row.role] ||
        a.group - b.group ||
        (a.row.cost ?? 0) - (b.row.cost ?? 0) ||
        a.row.name.localeCompare(b.row.name),
    );
}

/**
 * What kind of card a row is, for the deck table: "Ground unit", "Space unit", "Upgrade",
 * "Event". Leaders and bases say so in their role, so they get nothing.
 */
export function cardKind(
  type: string | undefined,
  arenas: string[] | undefined,
): string | undefined {
  if (!type || type === 'Leader' || type === 'Base') return undefined;
  if (type === 'Unit' && arenas?.length) return `${arenas.join('/')} unit`;
  return type;
}

/** Copies borrowed from precons, per card. */
function loanCounts(loans: readonly PreconLoan[] | undefined): Map<string, number> {
  const map = new Map<string, number>();
  for (const loan of loans ?? []) {
    const key = cardKey(loan.setKey, loan.baseNumber);
    map.set(key, (map.get(key) ?? 0) + loan.count);
  }
  return map;
}

/** A stored deck (saved or precon) as table rows, each with what you have and still need. */
export function contentsToRows(
  contents: DeckContents & { borrowed?: readonly PreconLoan[] },
  lookup: Map<SetKey, DeckLookupSet>,
  owned: OwnedLookup,
  /** Copies of each card sealed in owned precons, if any: flags a need that a precon could fill. */
  inPrecons?: ReadonlyMap<string, number>,
): DeckRowWithNeed[] {
  const roled: Array<[DeckCardRef, DeckRole]> = [[contents.leader, 'leader']];
  if (contents.secondLeader) roled.push([contents.secondLeader, 'leader']);
  roled.push([contents.base, 'base']);
  for (const ref of contents.mainDeck) roled.push([ref, 'deck']);
  for (const ref of contents.sideboard) roled.push([ref, 'sideboard']);

  const loaned = loanCounts(contents.borrowed);
  const sealed = new Map(inPrecons);
  const claimed = new Map<string, number>();
  const rows: DeckRowWithNeed[] = [];
  for (const [ref, role] of roled) {
    const row = refToRow(ref, role, lookup, owned, loaned, sealed, claimed);
    if (row) rows.push(row);
  }
  return rows;
}

/**
 * Per row (aligned with `rows`): copies of the card this deck could use right now, in the
 * binder or bulk box and not held by another built deck, plus any already in this deck's own
 * box. "Have" counts the whole collection; this is the part that is actually free. A card
 * listed twice (main deck and sideboard) shares its copies, rows taking them in order.
 */
export function availableCounts(
  rows: ReadonlyArray<Pick<DeckRowWithNeed, 'setKey' | 'baseNumber' | 'count'>>,
  free: OwnedLookup,
  inBox: ReadonlyMap<string, number>,
): number[] {
  const claimed = new Map<string, number>();
  return rows.map((row) => {
    const key = cardKey(row.setKey, row.baseNumber);
    const total = free(row.setKey, row.baseNumber) + (inBox.get(key) ?? 0);
    const here = Math.max(0, total - (claimed.get(key) ?? 0));
    claimed.set(key, (claimed.get(key) ?? 0) + Math.min(row.count, here));
    return here;
  });
}

/** Copies to buy before the deck can be built — leader, base and main deck, not sideboard. */
export function cardsNeeded(
  contents: DeckContents & { borrowed?: readonly PreconLoan[] },
  owned: OwnedLookup,
  includeSideboard = false,
): number {
  let needed = 0;
  const loaned = loanCounts(contents.borrowed);
  for (const [key, count] of requiredCounts(contents, includeSideboard)) {
    const { setKey, baseNumber } = parseCardKey(key);
    needed += Math.max(0, count - owned(setKey, baseNumber) - (loaned.get(key) ?? 0));
  }
  return needed;
}

/**
 * Copies you own that this deck can't use yet: held by another built deck, waiting for a home,
 * or a printing kept out of decks. `free` is what is pullable. For a deck that is not built;
 * leader, base and main deck only, like `cardsNeeded`, unless `includeSideboard`.
 */
export function cardsUnavailable(
  contents: DeckContents & { borrowed?: readonly PreconLoan[] },
  owned: OwnedLookup,
  free: OwnedLookup,
  includeSideboard = false,
): number {
  let blocked = 0;
  const loaned = loanCounts(contents.borrowed);
  for (const [key, count] of requiredCounts(contents, includeSideboard)) {
    const { setKey, baseNumber } = parseCardKey(key);
    const have = Math.min(count - (loaned.get(key) ?? 0), owned(setKey, baseNumber));
    if (have > 0) blocked += Math.max(0, have - free(setKey, baseNumber));
  }
  return blocked;
}

/** Copies of sideboard cards still to buy: not needed to build, but the table lists them. */
export function sideboardNeeded(
  contents: DeckContents & { borrowed?: readonly PreconLoan[] },
  owned: OwnedLookup,
): number {
  return cardsNeeded(contents, owned, true) - cardsNeeded(contents, owned);
}

const poolCache = new WeakMap<Map<SetKey, DeckLookupSet>, CardPool>();

function poolFor(lookup: Map<SetKey, DeckLookupSet>): CardPool {
  let pool = poolCache.get(lookup);
  if (!pool) {
    pool = buildCardPool(
      [...lookup].map(([setKey, set]) => ({ setKey, baseCards: set.baseCards })),
    );
    poolCache.set(lookup, pool);
  }
  return pool;
}

/**
 * True when the deck holds a card that is not legal in its own saved format: today, a Premier deck
 * with a card that has rotated out. Nothing is reclassified or saved; the deck keeps its format
 * and is only flagged, so it matches what the editor reports.
 */
export function hasNonLegalCards(
  deck: DeckContents & { format?: PlayFormat },
  lookup: Map<SetKey, DeckLookupSet>,
  today?: Date,
): boolean {
  const format = deckFormat(deck);
  const pool = poolFor(lookup);
  return allCardRefs(deck).some((ref) => {
    const card = lookup.get(ref.setKey)?.byNumber.get(ref.baseNumber);
    return (
      card !== undefined &&
      !isLegalIn(
        format,
        { name: card.Name, subtitle: card.Subtitle, setKey: ref.setKey },
        pool,
        today,
      )
    );
  });
}

/**
 * Every rule the deck breaks in its own saved format, as the messages the editor shows: too few
 * cards, a copy limit, the wrong number of leaders or bases, and cards that rotated out or are
 * suspended. Empty when the deck is legal. Warnings (such as a long sideboard) are not included.
 * Only the cards' identities matter here, so ownership is ignored.
 */
export function deckLegalityErrors(
  deck: DeckContents & { format?: PlayFormat },
  lookup: Map<SetKey, DeckLookupSet>,
  today?: Date,
): string[] {
  const rows = contentsToRows(deck, lookup, () => 0);
  return checkDeckLegality(rows, deckFormat(deck), poolFor(lookup), today)
    .issues.filter((issue) => issue.severity === 'error')
    .map((issue) => issue.message);
}

export type RotationNotice = UpcomingRotation & {
  /** Distinct titles in the deck that will be illegal once the rotation takes effect. */
  cards: string[];
};

/**
 * Warns ahead of a Premier rotation: the deck's cards that are legal now but will have no legal
 * printing on the rotation day. Null outside the warning window, for other formats, or when none are.
 */
export function deckRotationNotice(
  deck: DeckContents & { format?: PlayFormat },
  lookup: Map<SetKey, DeckLookupSet>,
  today?: Date,
  rotations?: readonly PremierRotation[],
): RotationNotice | null {
  const format = deckFormat(deck);
  const pool = poolFor(lookup);
  const cards = new Map<string, string>();
  let upcoming: UpcomingRotation | null = null;
  for (const ref of allCardRefs(deck)) {
    const card = lookup.get(ref.setKey)?.byNumber.get(ref.baseNumber);
    if (!card) continue;
    const hit = rotatesOutSoon(
      format,
      { name: card.Name, subtitle: card.Subtitle, setKey: ref.setKey },
      pool,
      today,
      rotations,
    );
    if (!hit) continue;
    upcoming = hit;
    cards.set(
      card.Name + '|' + (card.Subtitle ?? ''),
      card.Subtitle ? `${card.Name} - ${card.Subtitle}` : card.Name,
    );
  }
  return upcoming ? { ...upcoming, cards: [...cards.values()] } : null;
}

/** "3 cards rotate out of Premier on Feb 12, 2027 (in 45 days): A, B, C (+1 more)". */
export function rotationNoticeText(notice: RotationNotice, formatName: string): string {
  const n = notice.cards.length;
  const shown = notice.cards.slice(0, 3).join(', ');
  const more = n > 3 ? ` (+${n - 3} more)` : '';
  return `${n} card${n === 1 ? '' : 's'} rotate${n === 1 ? 's' : ''} out of ${formatName} on ${rotationWhen(
    notice.effective,
    notice.daysAway,
  )}: ${shown}${more}`;
}

export function formatLabel(deck: DeckContents & { format?: PlayFormat }): string {
  return FORMAT_RULES[deckFormat(deck)].label;
}

const AFFILIATIONS = new Set(['Heroism', 'Villainy']);

/**
 * The aspects a deck plays: its leader's and base's primary aspects, in that order, then
 * Heroism or Villainy last. Duplicates stay — a Vigilance leader on a Vigilance base pays
 * for double-Vigilance cards, so the deck shows two.
 */
export function deckAspects(contents: DeckContents, lookup: Map<SetKey, DeckLookupSet>): string[] {
  const refs = [contents.leader, contents.secondLeader, contents.base];
  const aspects = refs.flatMap((ref) =>
    ref ? (lookup.get(ref.setKey)?.byNumber.get(ref.baseNumber)?.Aspects ?? []) : [],
  );
  const primary = aspects.filter((aspect) => !AFFILIATIONS.has(aspect));
  // Twin Suns leaders can share an affiliation; one symbol says it.
  const affiliation = [...new Set(aspects.filter((aspect) => AFFILIATIONS.has(aspect)))];
  return [...primary, ...affiliation];
}
