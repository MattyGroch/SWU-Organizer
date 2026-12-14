import type { ReactNode } from 'react';

import { useCardImage } from '../binder/useCardImage';
import { artUrl } from '~/domain/catalog';
import type { FirstPrinting } from '~/domain/preconLedger';
import type { DeckContents } from '~/domain/deckContents';
import type { SetKey } from '~/domain/types';

import styles from './DeckBanner.module.css';

function CardPicture({
  setKey,
  baseNumber,
  printingOf,
  className,
}: {
  setKey: SetKey;
  baseNumber: number;
  printingOf: FirstPrinting;
  className: string | undefined;
}) {
  // Sets number their printings differently (`005` in most, `1` in TS26), so ask the catalog
  // for the card's real number. A card it does not know has no art.
  const num = printingOf(setKey, baseNumber);
  const url = num ? artUrl(setKey, num) : undefined;
  const { src } = useCardImage(url);
  return src ? <img className={className} src={src} alt="" /> : null;
}

/**
 * The leader's art as a wide banner with the base tucked into its corner, so a deck is
 * recognised by its picture. Decorative: the name beneath is the control. A card whose art
 * is missing or still loading leaves the banner a plain dark band, never a hole.
 */
export function DeckBanner({
  deck,
  printingOf,
  onClick,
  children,
}: {
  deck: DeckContents;
  printingOf: FirstPrinting;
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
        setKey={deck.leader.setKey}
        baseNumber={deck.leader.baseNumber}
        printingOf={printingOf}
        className={styles.leader}
      />
      {deck.secondLeader && (
        <CardPicture
          setKey={deck.secondLeader.setKey}
          baseNumber={deck.secondLeader.baseNumber}
          printingOf={printingOf}
          className={styles.leader2}
        />
      )}
      <CardPicture
        setKey={deck.base.setKey}
        baseNumber={deck.base.baseNumber}
        printingOf={printingOf}
        className={styles.base}
      />
      {children}
    </div>
  );
}

/**
 * Desktop: two small card pictures at the head of the row, the leader and the base (a Twin
 * Suns deck shows both leaders instead). A fixed pair of slots, so names line up whatever
 * a deck holds; a card with no art leaves its slot a plain tile.
 */
export function DeckThumbs({
  deck,
  printingOf,
}: {
  deck: DeckContents;
  printingOf: FirstPrinting;
}) {
  const [first, second] = [deck.leader, deck.secondLeader ?? deck.base];
  return (
    <span className={styles.thumbs}>
      {[first, second].map((ref, i) => (
        <span key={i} className={styles.thumb}>
          <CardPicture
            setKey={ref.setKey}
            baseNumber={ref.baseNumber}
            printingOf={printingOf}
            className={styles.thumbImg}
          />
        </span>
      ))}
    </span>
  );
}
