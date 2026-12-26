import type { CSSProperties } from 'react';

import styles from './BinderCell.module.css';
import { foilMask } from './foilMask';

type Props = {
  type: string | undefined;
  hasSubtitle: boolean;
  /** How many aspect icons the card carries. */
  aspects: number;
  fortification: boolean;
  /** The card's number; only staggers the idle animation. */
  number: string | number;
  /** The picture the foil sits on; undefined when there is no art, so no mask applies. */
  artNumber: string | undefined;
  /** Promo, Prestige and Showcase foils are painted edge to edge, text box included. */
  fullFoil: boolean;
};

/**
 * The foil finish painted over a card's art: the rainbow sheen, masked off the matte
 * text boxes. Shared by the binder cells and the Stats display. The parent must be
 * `position: relative` and, for the light to follow a mouse, call `trackFoilLight` and
 * `releaseFoilLight` (foilLight.ts) from its pointer events.
 */
export function FoilOverlay({
  type,
  hasSubtitle,
  aspects,
  fortification,
  number,
  artNumber,
  fullFoil,
}: Props) {
  return (
    <span
      className={styles.holo}
      aria-hidden="true"
      data-card-type={type}
      data-full-foil={fullFoil}
      style={
        {
          // Staggers the idle animation, so a page of foils doesn't shimmer in lockstep.
          '--foil-seed': (parseInt(String(number), 10) || 0) % 7,
          // Off the matte text boxes, which sit where the card's layout puts them. Not
          // over the text layout (no art), and not on Prestige and Showcase, which are
          // foil edge to edge, or Promos, whose layouts vary too much for one mask.
          ...(artNumber &&
            !fullFoil && {
              maskImage: foilMask({ type, hasSubtitle, aspects, artNumber, fortification }),
            }),
        } as CSSProperties
      }
    />
  );
}
