import { useState, type ReactNode } from 'react';

import { useCardImage } from '../binder/useCardImage';
import { artUrl } from '~/domain/catalog';
import type { Printing } from '~/domain/catalog';
import { deckArtNumber } from '~/domain/deckArt';
import type { SavedDeck } from '~/domain/decks';
import type { DeckCardRef } from '~/domain/deckContents';
import type { SetKey } from '~/domain/types';

import styles from './DeckBanner.module.css';

/** A card's printings, for finding the art of the one the deck holds. */
export type PrintingsOf = (setKey: SetKey, baseNumber: number) => readonly Printing[];

function CardPicture({
  deck,
  card,
  printingsOf,
  className,
}: {
  deck: SavedDeck;
  card: DeckCardRef;
  printingsOf: PrintingsOf;
  className: string | undefined;
}) {
  // Sets number their printings differently (`005` in most, `1` in TS26) and a built deck may
  // hold a Hyperspace or Showcase copy, so ask for the printing the deck actually has. A card
  // the catalog does not know has no art.
  const printings = printingsOf(card.setKey, card.baseNumber);
  const num = deckArtNumber(deck, card, printings);
  const url = num ? artUrl(card.setKey, num) : undefined;
  const { src } = useCardImage(url);
  const [portrait, setPortrait] = useState(false);
  if (!src) return null;
  // Only Normal art has the black border and frame other cards are measured by; Hyperspace,
  // Showcase and promo art run to the very edge, so they look larger beside it. They are
  // drawn inset in a black frame to match. Prestige art is portrait: shown whole, not cropped.
  const borderless = printings.find((p) => p.num === num)?.variant !== 'normal';
  return (
    <span className={className} data-borderless={borderless} data-portrait={portrait}>
      <img
        className={styles.art}
        src={src}
        alt=""
        onLoad={(event) =>
          setPortrait(event.currentTarget.naturalHeight > event.currentTarget.naturalWidth)
        }
      />
    </span>
  );
}

/**
 * The leader's art as a wide banner with the base tucked into its corner, so a deck is
 * recognised by its picture. Decorative: the name beneath is the control. A card whose art
 * is missing or still loading leaves the banner a plain dark band, never a hole.
 */
export function DeckBanner({
  deck,
  printingsOf,
  onClick,
  children,
}: {
  deck: SavedDeck;
  printingsOf: PrintingsOf;
  onClick: () => void;
  /** Overlaid on the top-left corner: the format. */
  children?: ReactNode;
}) {
  return (
    // The deck's name button is the keyboard control; this is a larger tap target for it.
    <div
      className={`${styles.banner} ${deck.secondLeader ? styles.twin : styles.single}`}
      onClick={onClick}
    >
      <CardPicture
        deck={deck}
        card={deck.leader}
        printingsOf={printingsOf}
        className={styles.leader}
      />
      {deck.secondLeader && (
        <CardPicture
          deck={deck}
          card={deck.secondLeader}
          printingsOf={printingsOf}
          className={styles.leader2}
        />
      )}
      <CardPicture deck={deck} card={deck.base} printingsOf={printingsOf} className={styles.base} />
      {children}
    </div>
  );
}

/**
 * Desktop: two small card pictures at the head of the row, the leader and the base (a Twin
 * Suns deck shows both leaders instead). A fixed pair of slots, so names line up whatever
 * a deck holds; a card with no art leaves its slot a plain tile.
 */
export function DeckThumbs({ deck, printingsOf }: { deck: SavedDeck; printingsOf: PrintingsOf }) {
  const [first, second] = [deck.leader, deck.secondLeader ?? deck.base];
  return (
    <span className={styles.thumbs}>
      {[first, second].map((ref, i) => (
        <span key={i} className={styles.thumb}>
          <CardPicture
            deck={deck}
            card={ref}
            printingsOf={printingsOf}
            className={styles.thumbImg}
          />
        </span>
      ))}
    </span>
  );
}
