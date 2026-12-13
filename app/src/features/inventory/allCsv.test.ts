import { describe, expect, it } from 'vitest';

import { allCsvFilename, allRowsCsv } from './allCsv';
import type { AllRow } from './allRows';

const row = (extra: Partial<AllRow> = {}): AllRow => ({
  id: 'LOF:039',
  setKey: 'LOF',
  base: 39,
  num: '039',
  name: 'Darth Sidious',
  subtitle: 'The Phantom Menace',
  variant: 'normal',
  printing: 'Normal',
  count: 3,
  places: [
    { kind: 'binder', page: 4, row: 1, column: 3, count: 1 },
    { kind: 'bulk', count: 2 },
  ],
  keepOut: false,
  toConfirm: false,
  type: 'Unit',
  cost: 5,
  aspects: ['Villainy', 'Command'],
  rarity: 'Legendary',
  ...extra,
});

const lines = (csv: string) => csv.replace('﻿', '').trimEnd().split('\r\n');

describe('allRowsCsv', () => {
  const all = ['type', 'cost', 'aspects', 'rarity'] as const;

  it('writes a header and one line per row, with the columns shown', () => {
    const csv = allRowsCsv([row()], all);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(lines(csv)).toEqual([
      'Card,Subtitle,Set,Number,Printing,Type,Cost,Aspects,Rarity,Copies,Where',
      'Darth Sidious,The Phantom Menace,LOF,039,Normal,Unit,5,"Villainy, Command",Legendary,3,Binder LOF p4 r1 c3 ×1; Bulk box ×2',
    ]);
  });

  it('leaves out the detail columns that are hidden', () => {
    expect(lines(allRowsCsv([row()], ['cost']))[0]).toBe(
      'Card,Subtitle,Set,Number,Printing,Cost,Copies,Where',
    );
  });

  it('leaves a missing value empty, and quotes what needs it', () => {
    const csv = allRowsCsv(
      [row({ subtitle: undefined, cost: undefined, name: 'Say "hi", Han', places: [] })],
      all,
    );
    expect(lines(csv)[1]).toBe(
      '"Say ""hi"", Han",,LOF,039,Normal,Unit,,"Villainy, Command",Legendary,3,',
    );
  });

  it('keeps a cell from running as a formula', () => {
    expect(lines(allRowsCsv([row({ name: '=SUM(A1)' })], []))[1]).toMatch(/^'=SUM\(A1\),/);
  });

  it('is only the header when there are no rows', () => {
    expect(lines(allRowsCsv([], []))).toHaveLength(1);
  });
});

describe('allCsvFilename', () => {
  it('uses local time with no colons', () => {
    expect(allCsvFilename(new Date(2026, 11, 13, 14, 3, 5))).toBe(
      'SWU-Everything-2026-12-13-140305.csv',
    );
  });
});
