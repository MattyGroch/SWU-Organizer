import { variantLabel, VARIANTS, type VariantSlug } from './catalog';
import { cardKey } from './deckBuild';
import type { DeckCardRef } from './deckContents';
import { parseDeckLibrary, type SavedDeck } from './decks';
import type { VariantCounts } from './ownership';
import type { SetKey } from './types';

/** An owned row as the change log keeps it: everything but the timestamp. */
export type OwnedSnap = {
  id: string;
  setKey: SetKey;
  base: number;
  num: string;
  variant: VariantSlug;
  count: number;
  bulk?: number;
  unhoused?: number;
  checked?: true;
  keepOut?: true;
};

type OwnedLike = OwnedSnap & { updatedAt?: number };

export function ownedSnap(row: OwnedLike): OwnedSnap {
  return {
    id: row.id,
    setKey: row.setKey,
    base: row.base,
    num: row.num,
    variant: row.variant,
    count: row.count,
    ...(row.bulk ? { bulk: row.bulk } : {}),
    ...(row.unhoused ? { unhoused: row.unhoused } : {}),
    ...(row.checked ? { checked: true as const } : {}),
    ...(row.keepOut ? { keepOut: true as const } : {}),
  };
}

export function sameOwned(a: OwnedSnap | null, b: OwnedSnap | null): boolean {
  if (!a || !b) return a === b;
  return JSON.stringify(ownedSnap(a)) === JSON.stringify(ownedSnap(b));
}

/** What changed on one printing, in words: "copies 1 → 2", "bulk 0 → 1". */
export function ownedLines(before: OwnedSnap | null, after: OwnedSnap | null): string[] {
  const b = before ?? { count: 0 };
  const a = after ?? { count: 0 };
  const lines: string[] = [];
  const num = (label: string, x: number | undefined, y: number | undefined) => {
    if ((x ?? 0) !== (y ?? 0)) lines.push(`${label} ${x ?? 0} → ${y ?? 0}`);
  };
  num('copies', b.count, a.count);
  num('in bulk box', (b as OwnedSnap).bulk, (a as OwnedSnap).bulk);
  num('waiting for a home', (b as OwnedSnap).unhoused, (a as OwnedSnap).unhoused);
  const flag = (label: string, x: boolean | undefined, y: boolean | undefined) => {
    if (!!x !== !!y) lines.push(y ? label : `no longer ${label}`);
  };
  flag('promo confirmed', (b as OwnedSnap).checked, (a as OwnedSnap).checked);
  flag('kept out of decks', (b as OwnedSnap).keepOut, (a as OwnedSnap).keepOut);
  return lines;
}

export type ChangeKind = 'added' | 'removed' | 'moved' | 'other';

/**
 * What a change did to the inventory: more copies (`added`), fewer (`removed`), the same
 * copies in a different place (`moved`: binder, bulk box, waiting for a home), or neither
 * (`other`: a flag, or anything about a deck that isn't its creation or deletion).
 */
export function changeKind(entry: Pick<ChangeEntry, 'area' | 'before' | 'after'>): ChangeKind {
  if (entry.area === 'decks') {
    if (!entry.before && entry.after) return 'added';
    if (entry.before && !entry.after) return 'removed';
    return 'other';
  }
  const before = entry.before as OwnedSnap | null;
  const after = entry.after as OwnedSnap | null;
  const delta = (after?.count ?? 0) - (before?.count ?? 0);
  if (delta > 0) return 'added';
  if (delta < 0) return 'removed';
  const placed = (s: OwnedSnap | null) => `${s?.bulk ?? 0}:${s?.unhoused ?? 0}`;
  return placed(before) !== placed(after) ? 'moved' : 'other';
}

/**
 * A group of changes in a few words: "300 cards added", "12 cards to binders, 288 to bulk".
 * Copies are counted, not rows. A change that moves copies without adding or removing any
 * counts toward where they went; flags and deck edits are tallied last.
 */
export function summarizeGroup(entries: readonly Pick<ChangeEntry, 'area' | 'before' | 'after'>[]) {
  let added = 0;
  let removed = 0;
  let toBinder = 0;
  let toBulk = 0;
  let toWaiting = 0;
  let decksMade = 0;
  let decksGone = 0;
  let decksBuilt = 0;
  let decksTaken = 0;
  let decksEdited = 0;
  let confirmed = 0;
  let keptOut = 0;
  let released = 0;
  let other = 0;
  const binderOf = (s: OwnedSnap | null) =>
    s ? Math.max(0, s.count - (s.bulk ?? 0) - (s.unhoused ?? 0)) : 0;
  for (const e of entries) {
    if (e.area === 'decks') {
      const kind = changeKind(e);
      if (kind === 'added') decksMade++;
      else if (kind === 'removed') decksGone++;
      else {
        const was = !!(e.before as SavedDeck | null)?.constructed;
        const is = !!(e.after as SavedDeck | null)?.constructed;
        if (!was && is) decksBuilt++;
        else if (was && !is) decksTaken++;
        else decksEdited++;
      }
      continue;
    }
    const b = e.before as OwnedSnap | null;
    const a = e.after as OwnedSnap | null;
    const delta = (a?.count ?? 0) - (b?.count ?? 0);
    if (delta > 0) added += delta;
    else if (delta < 0) removed -= delta;
    else if (changeKind(e) === 'moved') {
      toBinder += Math.max(0, binderOf(a) - binderOf(b));
      toBulk += Math.max(0, (a?.bulk ?? 0) - (b?.bulk ?? 0));
      toWaiting += Math.max(0, (a?.unhoused ?? 0) - (b?.unhoused ?? 0));
    } else if (!b?.checked && a?.checked) confirmed++;
    else if (!b?.keepOut && a?.keepOut) keptOut++;
    else if (b?.keepOut && !a?.keepOut) released++;
    else other++;
  }
  const cards = (n: number) => `${n} ${n === 1 ? 'card' : 'cards'}`;
  const parts: string[] = [];
  if (added) parts.push(`${cards(added)} added`);
  if (removed) parts.push(`${cards(removed)} removed`);
  const moves = [
    toBinder && (toBinder === 1 ? 'to a binder' : 'to binders'),
    toBulk && 'to bulk',
    toWaiting && 'waiting for a home',
  ].map((label, i) => (label ? [[toBinder, toBulk, toWaiting][i]!, label] : null));
  const real = moves.filter((m): m is [number, string] => m !== null);
  real.forEach(([n, label], i) => parts.push(`${i === 0 ? cards(n) : n} ${label}`));
  if (decksMade) parts.push(`${decksMade} ${decksMade === 1 ? 'deck' : 'decks'} created`);
  if (decksGone) parts.push(`${decksGone} ${decksGone === 1 ? 'deck' : 'decks'} deleted`);
  const decks = (n: number) => `${n} ${n === 1 ? 'deck' : 'decks'}`;
  if (decksBuilt) parts.push(`${decks(decksBuilt)} built from the binder`);
  if (decksTaken) parts.push(`${decks(decksTaken)} taken apart`);
  if (confirmed) parts.push(`${confirmed} ${confirmed === 1 ? 'promo' : 'promos'} confirmed`);
  if (keptOut) parts.push(`${cards(keptOut)} kept out of decks`);
  if (released) parts.push(`${cards(released)} released to decks`);
  if (decksEdited) parts.push(`${decksEdited} ${decksEdited === 1 ? 'deck' : 'decks'} edited`);
  if (other) parts.push(`${other} ${other === 1 ? 'other change' : 'other changes'}`);
  return parts.join(', ');
}

/** A line about a deck; `card` names the card it is about, when it is about one. */
export type DeckLine = { text: string; card?: { setKey: SetKey; base: number } };

const cardsOf = (refs: readonly DeckCardRef[]) => {
  const out = new Map<string, DeckCardRef>();
  for (const ref of refs) {
    const key = cardKey(ref.setKey, ref.baseNumber);
    const have = out.get(key);
    out.set(key, have ? { ...have, count: have.count + ref.count } : ref);
  }
  return out;
};

function compareCards(
  before: readonly DeckCardRef[],
  after: readonly DeckCardRef[],
  verb: string,
  lines: DeckLine[],
): void {
  const b = cardsOf(before);
  const a = cardsOf(after);
  for (const key of new Set([...b.keys(), ...a.keys()])) {
    const from = b.get(key);
    const to = a.get(key);
    const ref = to ?? from!;
    const card = { setKey: ref.setKey, base: ref.baseNumber };
    if ((from?.count ?? 0) !== (to?.count ?? 0)) {
      lines.push({ card, text: `${verb} ${from?.count ?? 0} → ${to?.count ?? 0}` });
    }
    // Which printings a built deck holds: the Obi-Wan case lives here.
    const fromV: VariantCounts = from?.variants ?? {};
    const toV: VariantCounts = to?.variants ?? {};
    for (const variant of VARIANTS) {
      if ((fromV[variant] ?? 0) === (toV[variant] ?? 0)) continue;
      lines.push({
        card,
        text: `holds ${variantLabel(variant)} ${fromV[variant] ?? 0} → ${toV[variant] ?? 0}`,
      });
    }
  }
}

/** What changed in one deck, in words. A new or deleted deck is one line. */
export function deckLines(before: SavedDeck | null, after: SavedDeck | null): DeckLine[] {
  if (!before && after) return [{ text: 'deck created' }];
  if (before && !after) return [{ text: 'deck deleted' }];
  if (!before || !after) return [];
  const lines: DeckLine[] = [];
  if (before.name !== after.name) lines.push({ text: `renamed from "${before.name}"` });
  if (!!before.constructed !== !!after.constructed) {
    lines.push({ text: after.constructed ? 'built from the binder' : 'taken apart' });
  }
  if (before.physical !== after.physical) {
    lines.push({
      text: after.physical ? 'marked as a real extra deck' : 'no longer a real extra deck',
    });
  }
  if (before.copies !== after.copies)
    lines.push({ text: `copies ${before.copies} → ${after.copies}` });
  compareCards([before.leader], [after.leader], 'leader', lines);
  compareCards([before.base], [after.base], 'base', lines);
  compareCards(before.mainDeck, after.mainDeck, 'main deck', lines);
  compareCards(before.sideboard, after.sideboard, 'sideboard', lines);
  compareCards(before.pulledCards ?? [], after.pulledCards ?? [], 'pulled', lines);
  return lines;
}

export type DeckChange = { id: string; before: SavedDeck | null; after: SavedDeck | null };

/** Whether two versions of a deck are the same. `updatedAt` moves on every save; it isn't a change. */
export function sameDeck(a: SavedDeck | null, b: SavedDeck | null): boolean {
  const strip = (d: SavedDeck | null) => (d ? JSON.stringify({ ...d, updatedAt: '' }) : null);
  return strip(a) === strip(b);
}

/** Which decks differ between two stored libraries (saved decks only). */
export function diffLibraries(beforeJson: string | null, afterJson: string | null): DeckChange[] {
  const b = new Map(parseDeckLibrary(beforeJson).customDecks.map((d) => [d.id, d]));
  const a = new Map(parseDeckLibrary(afterJson).customDecks.map((d) => [d.id, d]));
  const out: DeckChange[] = [];
  for (const id of new Set([...b.keys(), ...a.keys()])) {
    const from = b.get(id) ?? null;
    const to = a.get(id) ?? null;
    if (!sameDeck(from, to)) out.push({ id, before: from, after: to });
  }
  return out;
}

/** One logged change. `before`/`after` are an `OwnedSnap` or a `SavedDeck`; null = absent. */
export type ChangeEntry = {
  id: string;
  at: number;
  /** Entries of one action share this, however many transactions it took. */
  groupId: string;
  /** What caused it: "Import", "Bulk fill", "Sync from another device", or "Edit". */
  source: string;
  area: 'inventory' | 'decks';
  /** The owned row's id (`SOR:012`) or the deck's id. */
  key: string;
  before: OwnedSnap | SavedDeck | null;
  after: OwnedSnap | SavedDeck | null;
  /** When this change was undone, if it has been. */
  undone?: number;
};

export type ChangeGroup = {
  groupId: string;
  source: string;
  /** Newest entry's time. */
  at: number;
  entries: ChangeEntry[];
};

/** Entries as groups, newest group first, entries within a group oldest first. */
export function groupEntries(entries: readonly ChangeEntry[]): ChangeGroup[] {
  const groups = new Map<string, ChangeGroup>();
  for (const entry of entries) {
    const group = groups.get(entry.groupId);
    if (group) {
      group.entries.push(entry);
      group.at = Math.max(group.at, entry.at);
    } else {
      groups.set(entry.groupId, {
        groupId: entry.groupId,
        source: entry.source,
        at: entry.at,
        entries: [entry],
      });
    }
  }
  for (const group of groups.values()) group.entries.sort((x, y) => x.at - y.at);
  return [...groups.values()].sort((x, y) => y.at - x.at);
}

/**
 * Changes arriving from another device land in several small batches, one per sync. Joins
 * neighbouring batches (newest first, within `gapMs`) into one group so an action there
 * reads as one line. Display only: nothing stored changes.
 */
export function mergeSyncGroups(
  groups: readonly ChangeGroup[],
  source = 'Sync from another device',
  gapMs = 120_000,
): ChangeGroup[] {
  const out: ChangeGroup[] = [];
  for (const group of groups) {
    const last = out[out.length - 1];
    if (last && last.source === source && group.source === source && last.at - group.at <= gapMs) {
      last.entries = [...group.entries, ...last.entries].sort((x, y) => x.at - y.at);
      continue;
    }
    out.push({ ...group });
  }
  return out;
}

const DAY = 86_400_000;

/** Which entries to delete: older than `days`, then the oldest beyond `cap`. */
export function entriesToPrune(
  entries: readonly Pick<ChangeEntry, 'id' | 'at'>[],
  now: number,
  { days = 90, cap = 20_000 } = {},
): string[] {
  const newestFirst = [...entries].sort((x, y) => y.at - x.at);
  return newestFirst.filter((e, i) => now - e.at > days * DAY || i >= cap).map((e) => e.id);
}
