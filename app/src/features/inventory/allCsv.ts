import { placeLabel, type AllRow } from './allRows';
import type { DetailColumn } from './columnPrefs';

/** The byte-order mark. Built, not written, so no editor or formatter turns it into a raw character. */
const BOM = String.fromCharCode(0xfeff);

/** A CSV cell: quoted when it holds a comma, quote or line break, quotes doubled. */
function cell(value: string | number | undefined): string {
  let text = value === undefined ? '' : String(value);
  // A spreadsheet runs a cell starting with these as a formula.
  if (/^[=+@]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Where a printing's copies are, in words: "Binder LOF p4 r1 c3 ×1; Bulk box ×2". */
function whereText(row: AllRow): string {
  return row.places.map((p) => `${placeLabel(p, row.setKey)} ×${p.count}`).join('; ');
}

/**
 * The table as CSV, one line per row in the order given: name, subtitle, set, number and
 * printing, then the detail columns that are showing, then copies and where. Text only, so
 * badges and icons become the rarity, cost and aspect names. UTF-8 with a byte-order mark,
 * which is what makes Excel read accented names correctly, and CRLF line ends.
 */
export function allRowsCsv(rows: readonly AllRow[], columns: readonly DetailColumn[]): string {
  const details: [DetailColumn, string, (row: AllRow) => string | number | undefined][] = [
    ['type', 'Type', (r) => r.type],
    ['cost', 'Cost', (r) => r.cost],
    ['aspects', 'Aspects', (r) => r.aspects.join(', ')],
    ['rarity', 'Rarity', (r) => r.rarity],
  ];
  const shown = details.filter(([key]) => columns.includes(key));
  const lines = [
    [
      'Card',
      'Subtitle',
      'Set',
      'Number',
      'Printing',
      ...shown.map(([, h]) => h),
      'Copies',
      'Where',
    ],
    ...rows.map((row) => [
      row.name,
      row.subtitle,
      row.setKey,
      row.num,
      row.printing,
      ...shown.map(([, , get]) => get(row)),
      row.count,
      whereText(row),
    ]),
  ];
  return `${BOM}${lines.map((line) => line.map(cell).join(',')).join('\r\n')}\r\n`;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** `SWU-Everything-2026-12-13-143205.csv`, in local time; no colons. */
export function allCsvFilename(at: Date): string {
  const date = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
  const time = `${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`;
  return `SWU-Everything-${date}-${time}.csv`;
}

/** Saves the text as a CSV file download. */
export function downloadCsv(text: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}
