import type { CSSProperties } from 'react';

import { artUrl, variantLabel } from '~/domain/catalog';
import { isLandscapeArt, selectArtPrinting, shownArtNumber } from '~/domain/artSelection';
import { FoilOverlay } from '~/features/binder/FoilOverlay';
import { releaseFoilLight, trackFoilLight } from '~/features/binder/foilLight';
import { useCardImage } from '~/features/binder/useCardImage';
import { InventoryLink } from '~/features/inventory/inventoryLinks';
import { formatUsd } from '~/ui/format';

import type { DisplayCard } from './collectionStats';
import binder from '~/features/binder/BinderCell.module.css';
import styles from './DisplayCase.module.css';

/** The collection's most valuable printings, as the binder would show them. */
export function DisplayCase({ cards }: { cards: readonly DisplayCard[] }) {
  return (
    <ul className={styles.case}>
      {cards.map((item) => (
        <li key={`${item.setKey}-${item.printing.num}`}>
          <DisplayItem item={item} />
        </li>
      ))}
    </ul>
  );
}

function DisplayItem({ item }: { item: DisplayCard }) {
  const { card, printing, setKey } = item;
  // The art the binder would show for just this printing: foil siblings share the picture.
  const choice = selectArtPrinting(card, { total: 1, byVariant: { [printing.variant]: 1 } });
  const artNumber = shownArtNumber(choice.printing, item.promoArt);
  const { src, state } = useCardImage(artUrl(setKey, artNumber));
  const showArt = state === 'ready' && !!src;
  const rotated = isLandscapeArt(card.type);
  const label = `${card.name}${card.subtitle ? `, ${card.subtitle}` : ''}`;

  return (
    <InventoryLink
      target={{ place: 'set', setKey, view: 'binder', card: card.base }}
      className={styles.item}
      aria-label={`${label}, ${variantLabel(printing.variant)}, ${item.price === undefined ? 'price unknown' : formatUsd(item.price)}${
        choice.foil ? '. Foil.' : ''
      }`}
    >
      <span
        className={styles.frame}
        data-foil={choice.foil}
        onPointerMove={choice.foil ? trackFoilLight : undefined}
        onPointerLeave={choice.foil ? releaseFoilLight : undefined}
        style={{ '--pocket-w': 5, '--pocket-h': 7 } as CSSProperties}
      >
        {showArt ? (
          <img src={src} alt="" decoding="async" className={binder.art} data-rotated={rotated} />
        ) : (
          <span className={styles.placeholder}>{card.name}</span>
        )}
        {choice.foil && (
          <FoilOverlay
            type={card.type}
            hasSubtitle={!!card.subtitle}
            aspects={card.aspects.length}
            fortification={card.traits?.includes('FORTIFICATION') ?? false}
            number={card.base}
            artNumber={showArt ? artNumber : undefined}
            fullFoil={choice.fullFoil}
          />
        )}
      </span>
      <span className={styles.caption}>
        <span className={styles.price}>
          {item.price === undefined ? 'Price unknown' : formatUsd(item.price)}
        </span>
        <span className={styles.name}>{label}</span>
        <span className={styles.printing}>{variantLabel(printing.variant)}</span>
      </span>
    </InventoryLink>
  );
}
