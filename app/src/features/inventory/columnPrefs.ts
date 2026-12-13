/** The columns that can be hidden: the card's details. Card, printing, copies and where stay. */
export const DETAIL_COLUMNS = [
  { key: 'type', label: 'Type' },
  { key: 'cost', label: 'Cost' },
  { key: 'aspects', label: 'Aspects' },
  { key: 'rarity', label: 'Rarity' },
] as const;

export type DetailColumn = (typeof DETAIL_COLUMNS)[number]['key'];

const KEY = 'all:columns';
const DEFAULT: DetailColumn[] = DETAIL_COLUMNS.map((c) => c.key);

/** The columns shown, remembered on this device; every detail column until chosen. */
export function readColumns(): DetailColumn[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (Array.isArray(parsed)) {
      return DEFAULT.filter((key) => parsed.includes(key));
    }
  } catch {
    // Unreadable: every column.
  }
  return DEFAULT;
}

export function writeColumns(columns: readonly DetailColumn[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(columns));
  } catch {
    // Not remembered; fine.
  }
}
