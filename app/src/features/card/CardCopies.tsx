import type { LoadedSet } from '~/domain/catalog';
import type { SetKey } from '~/domain/types';

import { OwnedCopies } from './OwnedCopies';
import { useCardCopies } from './useCardCopies';

/** The owned-copies block for one card, reading its own data. */
export function CardCopies({
  sets,
  setKey,
  base,
}: {
  sets: Map<SetKey, LoadedSet>;
  setKey: SetKey;
  base: number;
}) {
  return <OwnedCopies copies={useCardCopies(sets, { setKey, base })} />;
}
