import { describe, expect, it } from 'vitest';

import { summariseCopies, type CopyRow } from './ownedCopies';

const row = (over: Partial<CopyRow>): CopyRow => ({
  setKey: 'SOR',
  num: '059',
  variant: 'normal',
  home: 'binder',
  count: 1,
  ...over,
});
const decks = new Map([['d1', 'Leia Aggro']]);

describe('summariseCopies', () => {
  it('says nothing for a card with no copies', () => {
    expect(summariseCopies([], decks)).toEqual({ total: 0, printings: [] });
  });

  it('finds both copies when they are both in a deck', () => {
    const copies = summariseCopies([row({ home: 'deck:d1:main', count: 2 })], decks);
    expect(copies.total).toBe(2);
    expect(copies.printings).toEqual([
      {
        setKey: 'SOR',
        num: '059',
        variant: 'normal',
        count: 2,
        places: [{ label: 'Leia Aggro', count: 2 }],
      },
    ]);
  });

  it('lists each printing with where its copies are, binder first then decks', () => {
    const copies = summariseCopies(
      [
        row({ home: 'deck:d1:side', count: 1 }),
        row({ home: 'binder', count: 1 }),
        row({ home: 'bulk', count: 2 }),
        row({ setKey: 'SHD', num: '012', variant: 'hyperspace', home: 'unhoused' }),
      ],
      decks,
      ['SOR', 'SHD'],
    );
    expect(copies.total).toBe(5);
    expect(copies.printings.map((p) => `${p.setKey}${p.num}`)).toEqual(['SOR059', 'SHD012']);
    expect(copies.printings[0]!.places).toEqual([
      { label: 'Binder', count: 1 },
      { label: 'Bulk box', count: 2 },
      { label: 'Leia Aggro (sideboard)', count: 1 },
    ]);
    expect(copies.printings[1]!.places).toEqual([{ label: 'Waiting to be put away', count: 1 }]);
  });

  it('does not count deck copies nobody owns', () => {
    const copies = summariseCopies(
      [row({ num: '', home: 'deck:d1:main', unverified: true })],
      decks,
    );
    expect(copies.total).toBe(0);
  });

  it('names a deck that is no longer in the library', () => {
    const copies = summariseCopies([row({ home: 'deck:gone:main' })], decks);
    expect(copies.printings[0]!.places[0]!.label).toBe('A deck');
  });
});
