import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo } from 'react';

import { readDeckLibrary } from '~/data/deckLibrary';
import { db } from '~/data/db';
import type { LoadedSet } from '~/domain/catalog';
import { summariseCopies, type CardCopies } from '~/domain/ownedCopies';
import type { SetKey } from '~/domain/types';

/**
 * How many copies of a card you own, per exact printing in any set (the same name,
 * subtitle and type), and where they are, decks included. Live: it follows the stored
 * ledger. `undefined` until the first read.
 */
export function useCardCopies(
  sets: Map<SetKey, LoadedSet>,
  card: { setKey: SetKey; base: number },
): CardCopies | undefined {
  const detail = sets.get(card.setKey)?.byNumber.get(card.base);
  const likeThis = useMemo(() => {
    const pairs: [SetKey, number][] = [];
    for (const [setKey, loaded] of sets) {
      for (const [base, other] of loaded.byNumber) {
        if (
          other.Name === detail?.Name &&
          (other.Subtitle ?? '') === (detail?.Subtitle ?? '') &&
          other.Type === detail?.Type
        ) {
          pairs.push([setKey, base]);
        }
      }
    }
    return pairs.length ? pairs : [[card.setKey, card.base] as [SetKey, number]];
  }, [sets, detail, card.setKey, card.base]);

  return useLiveQuery(async () => {
    const [rows, library] = await Promise.all([
      db.ledger.where('[setKey+base]').anyOf(likeThis).toArray(),
      readDeckLibrary(),
    ]);
    const deckNames = new Map(library.customDecks.map((deck) => [deck.id, deck.name]));
    return summariseCopies(rows, deckNames, [...sets.keys()]);
  }, [likeThis, sets]);
}
