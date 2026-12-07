import type { ResolvedDeckRow } from './decklist';
import { normalize } from './search';
import type { Card, SetKey } from './types';

export type PlayFormat = 'premier' | 'eternal' | 'twinSuns';
/** What the user picked in the UI; 'auto' infers the format from the decklist's leader count. */
export type FormatChoice = 'auto' | PlayFormat;

export const PLAY_FORMATS: readonly PlayFormat[] = ['premier', 'eternal', 'twinSuns'];

export function isPlayFormat(value: unknown): value is PlayFormat {
  return typeof value === 'string' && (PLAY_FORMATS as readonly string[]).includes(value);
}

export type PremierRotation = {
  /** Sets that leave Premier in this rotation. */
  sets: readonly SetKey[];
  /**
   * The release day of the set that triggers it, as a local `YYYY-MM-DD`. `null` while the
   * day is not yet announced: the rotation is known but not in force, so nothing rotates early.
   */
  effective: string | null;
};

/**
 * Premier rotation, once a year: the day the new set becomes legal, the three oldest legal sets
 * drop out. Each rotation takes effect on its own date, so a future one can be listed ahead of
 * time and switches on by itself. A card reprinted in a legal set stays legal. Eternal and
 * Twin Suns allow every set.
 */
export const PREMIER_ROTATIONS: readonly PremierRotation[] = [
  // A Lawless Time, March 2026: the first three sets.
  { sets: ['SOR', 'SHD', 'TWI'], effective: '2026-03-01' },
  // Legacy of Skywalker (SKY) becomes legal on 2027-02-12.
  { sets: ['JTL', 'LOF', 'SEC'], effective: '2027-02-12' },
];

export type Suspension = {
  name: string;
  /** The card's subtitle, as printed. Needed: several cards share a name (Cad Bane has four). */
  subtitle?: string;
  /** Formats it is suspended in. A card suspended in Premier stays legal in Eternal and Twin Suns. */
  formats: readonly PlayFormat[];
  /** The local `YYYY-MM-DD` it takes effect. */
  effective: string;
};

/**
 * Cards suspended from a format ("banned"), kept by hand from Fantasy Flight's announcements: there is
 * no feed. The Competitive Hub's list (https://www.swu-competitivehub.com/suspended-list/) tracks them and
 * links each source; last checked against it on 2026-12-06.
 *
 * - Premier suspensions have no end date; a card also leaves the list for good when it rotates.
 * - Eternal suspensions end with a set release (three releases from November 2026), not on a date.
 *   When that release is announced, remove the entry the day it takes effect.
 */
export const SUSPENDED_CARDS: readonly Suspension[] = [
  // https://starwarsunlimited.com/articles/cad-banned (published 2026-08-24; the Hub dates it 2026-08-31).
  {
    name: 'Cad Bane',
    subtitle: 'Still Faster Than You',
    formats: ['premier'],
    effective: '2026-08-31',
  },
  // https://starwarsunlimited.com/articles/premier-format-update-november-2026
  {
    name: 'Chimaera',
    subtitle: 'A Frightening Reality',
    formats: ['premier'],
    effective: '2026-11-09',
  },
  {
    name: 'Koska Reeves',
    subtitle: 'Warrior of Mandalore',
    formats: ['premier'],
    effective: '2026-11-09',
  },
  { name: 'Neel', subtitle: 'The Cutest Boy', formats: ['premier'], effective: '2026-11-09' },
  { name: 'Aggressive Negotiations', formats: ['premier'], effective: '2026-11-09' },
  // https://starwarsunlimited.com/articles/eternal-format-update-november-2026 — until Icons 2028 Edition.
  // The article names it "Data Vault"; the base is printed "Data Vault - Scarif".
  { name: 'Data Vault', subtitle: 'Scarif', formats: ['eternal'], effective: '2026-11-23' },
];

function localDay(date: Date): string {
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${mm}-${dd}`;
}

/** Sets that have rotated out of Premier as of `today` (the device's local date). */
export function rotatedFromPremier(
  today: Date = new Date(),
  rotations: readonly PremierRotation[] = PREMIER_ROTATIONS,
): ReadonlySet<SetKey> {
  const day = localDay(today);
  const rotated = new Set<SetKey>();
  for (const rotation of rotations) {
    if (rotation.effective === null || rotation.effective > day) continue;
    for (const setKey of rotation.sets) rotated.add(setKey);
  }
  return rotated;
}

export type FormatRules = {
  label: string;
  /** Exact number of leader cards the format requires. */
  leaders: number;
  /** Minimum main-deck size. */
  minDeck: number;
  /** Default copies allowed per card title, across main deck and sideboard combined. */
  copyLimit: number;
  maxSideboard: number;
};

export const FORMAT_RULES: Record<PlayFormat, FormatRules> = {
  premier: { label: 'Premier', leaders: 1, minDeck: 50, copyLimit: 3, maxSideboard: 10 },
  eternal: { label: 'Eternal', leaders: 1, minDeck: 50, copyLimit: 3, maxSideboard: 10 },
  twinSuns: { label: 'Twin Suns', leaders: 2, minDeck: 80, copyLimit: 1, maxSideboard: 10 },
};

/** Every set each card title is printed in — a reprint keeps a rotated card legal. */
export type CardPool = ReadonlyMap<string, ReadonlySet<SetKey>>;

export function buildCardPool(sets: Iterable<{ setKey: SetKey; baseCards: Card[] }>): CardPool {
  const pool = new Map<string, Set<SetKey>>();
  for (const set of sets) {
    for (const card of set.baseCards) {
      const key = titleKeyOf(card.Name, card.Subtitle);
      const printedIn = pool.get(key) ?? new Set<SetKey>();
      printedIn.add(set.setKey);
      pool.set(key, printedIn);
    }
  }
  return pool;
}

/** Is this card on the suspended list for the format on `today`? Every printing of it is. */
export function isSuspendedIn(
  format: PlayFormat,
  card: { name: string; subtitle?: string },
  today: Date = new Date(),
  suspensions: readonly Suspension[] = SUSPENDED_CARDS,
): boolean {
  const day = localDay(today);
  const key = titleKeyOf(card.name, card.subtitle);
  return suspensions.some(
    (s) =>
      s.formats.includes(format) && s.effective <= day && titleKeyOf(s.name, s.subtitle) === key,
  );
}

/**
 * Is this card legal in the format on `today`? Not if it is suspended there. Premier also needs a
 * printing in a set that has not rotated; every other format takes any set. A card missing from the
 * pool is judged by its own set.
 */
export function isLegalIn(
  format: PlayFormat,
  card: { name: string; subtitle?: string; setKey: SetKey },
  pool?: CardPool,
  today: Date = new Date(),
  rotations: readonly PremierRotation[] = PREMIER_ROTATIONS,
): boolean {
  if (isSuspendedIn(format, card, today)) return false;
  if (format !== 'premier') return true;
  const rotated = rotatedFromPremier(today, rotations);
  const printedIn = pool?.get(titleKeyOf(card.name, card.subtitle)) ?? [card.setKey];
  return [...printedIn].some((setKey) => !rotated.has(setKey));
}

/** How far ahead of a rotation the app starts warning. */
export const ROTATION_WARNING_DAYS = 60;

export type UpcomingRotation = {
  /** The local `YYYY-MM-DD` the rotation takes effect. */
  effective: string;
  /** Whole days from `today` to it; at least 1, since a rotation in force is not upcoming. */
  daysAway: number;
};

function dayNumber(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1) / 86_400_000;
}

/** The next dated rotation, if it is no more than `windowDays` away. One not yet dated is not upcoming. */
export function upcomingRotation(
  today: Date = new Date(),
  rotations: readonly PremierRotation[] = PREMIER_ROTATIONS,
  windowDays: number = ROTATION_WARNING_DAYS,
): UpcomingRotation | null {
  const day = localDay(today);
  const next = rotations
    .map((r) => r.effective)
    .filter((effective): effective is string => effective !== null && effective > day)
    .sort()[0];
  if (next === undefined) return null;
  const daysAway = Math.round(dayNumber(next) - dayNumber(day));
  return daysAway <= windowDays ? { effective: next, daysAway } : null;
}

/**
 * The upcoming rotation that will make this card illegal in Premier, if it is within the warning
 * window: legal today, but with no printing left in a legal set on the rotation day. A card that is
 * already illegal is flagged as that, not as upcoming.
 */
export function rotatesOutSoon(
  format: PlayFormat,
  card: { name: string; subtitle?: string; setKey: SetKey },
  pool?: CardPool,
  today: Date = new Date(),
  rotations: readonly PremierRotation[] = PREMIER_ROTATIONS,
): UpcomingRotation | null {
  if (format !== 'premier') return null;
  const upcoming = upcomingRotation(today, rotations);
  if (!upcoming || !isLegalIn(format, card, pool, today, rotations)) return null;
  const [y, m, d] = upcoming.effective.split('-').map(Number);
  const onTheDay = new Date(y ?? 0, (m ?? 1) - 1, d ?? 1);
  return isLegalIn(format, card, pool, onTheDay, rotations) ? null : upcoming;
}

export type DeckLegalityIssueCode =
  | 'leader-count'
  | 'base-count'
  | 'leader-copies'
  | 'base-copies'
  | 'deck-size'
  | 'copy-limit'
  | 'sideboard-size'
  | 'rotated'
  | 'suspended';

export type DeckLegalityIssue = {
  code: DeckLegalityIssueCode;
  /** Errors make the deck illegal; warnings are advisory only. */
  severity: 'error' | 'warning';
  message: string;
};

export type DeckStats = {
  leaderCount: number;
  baseCount: number;
  /** Total main-deck cards (sum of counts, not distinct titles). */
  mainDeckSize: number;
  sideboardSize: number;
  distinctMainDeckCards: number;
};

export type DeckLegality = {
  format: PlayFormat;
  /** Minimum main-deck size after any base text that changes it (Thermal Oscillator -5, the +10 base). */
  minDeck: number;
  /** True when the format was inferred from the decklist rather than chosen explicitly. */
  autoDetected: boolean;
  rules: FormatRules;
  stats: DeckStats;
  issues: DeckLegalityIssue[];
  /** True when there are no error-severity issues. */
  legal: boolean;
};

/** Cards are unique by title (name + subtitle), not by printing — the same card from two sets is still one card. */
function titleKey(row: ResolvedDeckRow): string {
  return titleKeyOf(row.name, row.subtitle);
}

function titleKeyOf(name: string, subtitle: string | undefined): string {
  return `${normalize(name)}|${normalize(subtitle ?? '')}`;
}

function displayTitle(row: ResolvedDeckRow): string {
  return row.subtitle ? `${row.name} - ${row.subtitle}` : row.name;
}

/**
 * Infers the play format from the decklist itself. Two leaders is the one unambiguous Twin Suns
 * signal — deck size can't be trusted, since an in-progress list is short of both minimums.
 * Otherwise a list holding a card Premier does not allow (rotated out, or suspended there) can
 * only be played as Eternal, so that is what it reads as; anything else is Premier. Rotation needs
 * the card pool to know every printing, so without one only suspensions can tip a list to Eternal.
 */
export function detectPlayFormat(
  rows: ResolvedDeckRow[],
  pool?: CardPool,
  today: Date = new Date(),
): PlayFormat {
  const leaderCopies = rows.filter((r) => r.role === 'leader').reduce((sum, r) => sum + r.count, 0);
  if (leaderCopies >= 2) return 'twinSuns';
  const outOfPremier = rows.some((row) =>
    pool ? !isLegalIn('premier', row, pool, today) : isSuspendedIn('premier', row, today),
  );
  return outOfPremier ? 'eternal' : 'premier';
}

/** Net change a base's text makes to the minimum deck size ("...decreased by 5 cards" is -5, "...increased by 10 cards" is +10). */
export function deckSizeAdjustment(rows: ResolvedDeckRow[]): number {
  let total = 0;
  for (const row of rows) {
    if (row.role !== 'base') continue;
    const match = /minimum deck size is (decreased|increased) by (\d+)/i.exec(row.text ?? '');
    if (match) total += (match[1]?.toLowerCase() === 'increased' ? 1 : -1) * Number(match[2]);
  }
  return total;
}

export function deckStats(rows: ResolvedDeckRow[]): DeckStats {
  let leaderCount = 0;
  let baseCount = 0;
  let mainDeckSize = 0;
  let sideboardSize = 0;
  let distinctMainDeckCards = 0;

  for (const row of rows) {
    if (row.role === 'leader') leaderCount += row.count;
    else if (row.role === 'base') baseCount += row.count;
    else if (row.role === 'deck') {
      mainDeckSize += row.count;
      distinctMainDeckCards++;
    } else if (row.role === 'sideboard') sideboardSize += row.count;
  }

  return { leaderCount, baseCount, mainDeckSize, sideboardSize, distinctMainDeckCards };
}

/**
 * Checks a resolved decklist against a format's deck-building rules. Pass the card pool
 * to check Premier rotation too.
 *
 * The copy limit is applied per card title across main deck and sideboard combined, and a card
 * whose own text overrides the limit (`maxCopies`, e.g. Swarming Vulture Droid) keeps its override
 * in both formats — card text beats the format's default.
 */
export function checkDeckLegality(
  rows: ResolvedDeckRow[],
  choice: FormatChoice = 'auto',
  pool?: CardPool,
  today: Date = new Date(),
): DeckLegality {
  const format = choice === 'auto' ? detectPlayFormat(rows, pool, today) : choice;
  const rules = FORMAT_RULES[format];
  const stats = deckStats(rows);
  const minDeck = Math.max(0, rules.minDeck + deckSizeAdjustment(rows));
  const issues: DeckLegalityIssue[] = [];

  if (stats.leaderCount !== rules.leaders) {
    issues.push({
      code: 'leader-count',
      severity: 'error',
      message: `${rules.label} needs exactly ${rules.leaders} leader${rules.leaders === 1 ? '' : 's'} — this deck has ${stats.leaderCount}.`,
    });
  }
  if (stats.baseCount !== 1) {
    issues.push({
      code: 'base-count',
      severity: 'error',
      message: `A deck needs exactly 1 base — this deck has ${stats.baseCount}.`,
    });
  }

  // A leader/base row with count > 1 means the same card was listed twice; in Twin Suns that also
  // means the two leaders aren't two different cards.
  for (const row of rows) {
    if (row.role !== 'leader' && row.role !== 'base') continue;
    if (row.count <= 1) continue;
    issues.push({
      code: row.role === 'leader' ? 'leader-copies' : 'base-copies',
      severity: 'error',
      message: `${displayTitle(row)} is listed ${row.count}× as a ${row.role} — only 1 copy of a ${row.role} is allowed.`,
    });
  }

  if (stats.mainDeckSize < minDeck) {
    issues.push({
      code: 'deck-size',
      severity: 'error',
      message: `${rules.label} needs at least ${minDeck} cards in the main deck — this deck has ${stats.mainDeckSize}.`,
    });
  }

  if (stats.sideboardSize > rules.maxSideboard) {
    issues.push({
      code: 'sideboard-size',
      severity: 'warning',
      message: `Sideboard has ${stats.sideboardSize} cards — the limit is ${rules.maxSideboard}.`,
    });
  }

  const byTitle = new Map<string, { title: string; count: number; limit: number }>();
  for (const row of rows) {
    if (row.role !== 'deck' && row.role !== 'sideboard') continue;
    const key = titleKey(row);
    const existing = byTitle.get(key);
    const limit = row.maxCopies ?? rules.copyLimit;
    if (existing) {
      existing.count += row.count;
      // Printings of one card should agree, but if they don't, the most permissive text wins.
      existing.limit = Math.max(existing.limit, limit);
    } else {
      byTitle.set(key, { title: displayTitle(row), count: row.count, limit });
    }
  }

  for (const entry of byTitle.values()) {
    if (entry.count <= entry.limit) continue;
    issues.push({
      code: 'copy-limit',
      severity: 'error',
      message:
        entry.limit === 1
          ? `${entry.title} appears ${entry.count}× — ${rules.label} allows only 1 copy of each card.`
          : `${entry.title} appears ${entry.count}× — the limit is ${entry.limit}.`,
    });
  }

  // Suspension needs no pool. Rotation needs every set a title is printed in, so it only runs with one.
  const suspended = new Set<string>();
  const rotated = new Set<string>();
  for (const row of rows) {
    if (isSuspendedIn(format, row, today)) suspended.add(displayTitle(row));
    else if (pool && !isLegalIn(format, row, pool, today)) rotated.add(displayTitle(row));
  }
  for (const title of suspended) {
    issues.push({
      code: 'suspended',
      severity: 'error',
      message: `${title} is suspended in ${rules.label}.`,
    });
  }
  for (const title of rotated) {
    issues.push({
      code: 'rotated',
      severity: 'error',
      message: `${title} has rotated out of ${rules.label} — none of its sets are legal.`,
    });
  }

  return {
    format,
    autoDetected: choice === 'auto',
    minDeck,
    rules,
    stats,
    issues,
    legal: !issues.some((i) => i.severity === 'error'),
  };
}
