import { artNumber, type Printing } from './catalog';
import type { DeckCardRef } from './deckContents';
import type { SavedDeck } from './decks';
import { VALUE_ORDER } from './ownership';
import { firstNormalPrinting } from './preconLedger';

/**
 * The printing number whose art stands for a deck's leader or base in the list.
 *
 * A built deck records which kind of printing each card is (Showcase, Hyperspace, …) in
 * `pulledCards`, so its list art matches the cards in its box. A deck that is not built, or
 * whose box did not record the printing, shows the Normal one. A foil has no picture of its
 * own and shows its plain counterpart's.
 */
export function deckArtNumber(
  deck: Pick<SavedDeck, 'constructed' | 'pulledCards'>,
  ref: DeckCardRef,
  printings: readonly Printing[],
): string | undefined {
  if (deck.constructed) {
    const held = deck.pulledCards.find(
      (card) => card.setKey === ref.setKey && card.baseNumber === ref.baseNumber,
    );
    // Most valuable first, like the Printings dialog.
    const variant = VALUE_ORDER.find((v) => (held?.variants?.[v] ?? 0) > 0);
    const printing = variant && printings.find((p) => p.variant === variant);
    if (printing) return artNumber(printings, printing);
  }
  return firstNormalPrinting(ref.baseNumber, printings);
}
