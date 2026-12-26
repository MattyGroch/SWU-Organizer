import { useMemo } from 'react';

import { artUrl, exactArtNumber, type LoadedSet } from '~/domain/catalog';
import { decksHoldingInSet, heldInSet } from '~/domain/deckBuild';
import { NO_HOMES, ownedFor, quotaForCard } from '~/domain/ownership';
import type { SetKey } from '~/domain/types';
import { selectionForCard } from '~/features/binder/useBinder';
import { useSetOwnership } from '~/features/binder/useOwnership';
import { SelectedCardPanel } from '~/features/binder/SelectedCardPanel';
import { CardCopies } from '~/features/card/CardCopies';
import { CardDetailDialog } from '~/features/card/CardDetailDialog';
import { useDeckLibrary } from '~/features/decks/useDeckLibrary';
import { useInventoryNavigate } from '~/features/inventory/inventoryNavigate';

type Props = {
  sets: Map<SetKey, LoadedSet>;
  /** The scanned card, in whichever set it was read as. */
  card: { setKey: SetKey; base: number; num: string };
  onClose: () => void;
};

/**
 * Quick Scan's card, opened in the same dialog as the Binder: large art, the card's panel
 * and where every copy is, with a way on to its binder pocket or its row in the list.
 * Read-only: the scan screen has its own Add, Correct and Undo.
 */
export function ScanCardDialog({ sets, card: scanned, onClose }: Props) {
  const navigate = useInventoryNavigate();
  const set = sets.get(scanned.setKey);
  const card = set?.byNumber.get(scanned.base);
  const ownership = useSetOwnership(scanned.setKey);
  const { library } = useDeckLibrary();
  const held = useMemo(() => heldInSet(library, scanned.setKey), [library, scanned.setKey]);
  const decks = useMemo(
    () => decksHoldingInSet(library, scanned.setKey),
    [library, scanned.setKey],
  );
  if (!set || !card) return null;

  const printings = set.exactByBase.get(card.Number) ?? [];
  const shown = printings.find((p) => p.num === scanned.num) ?? printings[0];
  const goTo = (view: 'binder' | 'list') => () =>
    void navigate({ place: 'set', setKey: scanned.setKey, view, card: card.Number });

  return (
    <CardDetailDialog
      label={card.Name}
      artSrc={shown ? artUrl(scanned.setKey, exactArtNumber(printings, shown)) : undefined}
      onGoToBinder={goTo('binder')}
      onGoToList={goTo('list')}
      onClose={onClose}
    >
      <SelectedCardPanel
        set={set}
        active={selectionForCard(card)}
        counts={ownedFor(ownership, card.Number)}
        held={held.get(card.Number) ?? NO_HOMES}
        decks={decks.get(card.Number) ?? []}
        quota={quotaForCard({ type: card.Type, maxCopies: card.MaxCopies })}
      />
      <CardCopies sets={sets} setKey={scanned.setKey} base={card.Number} />
    </CardDetailDialog>
  );
}
