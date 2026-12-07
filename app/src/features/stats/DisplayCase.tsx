import { useEffect, useRef, type CSSProperties } from 'react';

import { selectArtPrinting, shownArtNumber } from '~/domain/artSelection';
import { variantLabel } from '~/domain/catalog';
import { FoilOverlay } from '~/features/binder/FoilOverlay';
import { releaseFoilLight, trackFoilLight } from '~/features/binder/foilLight';
import { useCardArt } from '~/features/binder/useCardImage';
import { InventoryLink } from '~/features/inventory/inventoryLinks';
import { formatUsd } from '~/ui/format';

import type { DisplayCard } from './collectionStats';
import binder from '~/features/binder/BinderCell.module.css';
import styles from './DisplayCase.module.css';

/** The collection's most valuable printings, as the binder would show them. */
const ADVANCE_MS = 3500;
const PAUSE_AFTER_TOUCH_MS = 8000;

/**
 * On narrow screens the case is a scrolling carousel: step to the next card every few seconds,
 * wrapping at the end. Touch, wheel, hover or focus pauses it, so it never fights the user.
 * Where the whole case fits (desktop) nothing scrolls, so this does nothing.
 */
function useAutoAdvance(ref: React.RefObject<HTMLUListElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let pausedUntil = 0;
    let hovering = false;
    const pause = () => {
      pausedUntil = Date.now() + PAUSE_AFTER_TOUCH_MS;
    };
    const enter = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') hovering = true;
    };
    const leave = () => {
      hovering = false;
    };
    const timer = window.setInterval(() => {
      if (hovering || Date.now() < pausedUntil || document.hidden) return;
      if (el.scrollWidth <= el.clientWidth + 1) return;
      if (el.scrollLeft + el.clientWidth >= el.scrollWidth - 2) {
        el.scrollTo({ left: 0, behavior: 'smooth' });
        return;
      }
      const [a, b] = [el.children[0], el.children[1]] as (HTMLElement | undefined)[];
      el.scrollBy({
        left: a && b ? b.offsetLeft - a.offsetLeft : el.clientWidth,
        behavior: 'smooth',
      });
    }, ADVANCE_MS);
    el.addEventListener('touchstart', pause, { passive: true });
    el.addEventListener('pointerdown', pause);
    el.addEventListener('wheel', pause, { passive: true });
    el.addEventListener('focusin', pause);
    el.addEventListener('pointerenter', enter);
    el.addEventListener('pointerleave', leave);
    return () => {
      window.clearInterval(timer);
      el.removeEventListener('touchstart', pause);
      el.removeEventListener('pointerdown', pause);
      el.removeEventListener('wheel', pause);
      el.removeEventListener('focusin', pause);
      el.removeEventListener('pointerenter', enter);
      el.removeEventListener('pointerleave', leave);
    };
  }, [ref]);
}

export function DisplayCase({ cards }: { cards: readonly DisplayCard[] }) {
  const ref = useRef<HTMLUListElement>(null);
  useAutoAdvance(ref);
  return (
    <ul className={styles.case} ref={ref}>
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
  const artNumber = shownArtNumber(choice.printing, item.promoNum);
  const art = useCardArt({
    setKey,
    num: artNumber,
    type: card.type,
    doubleSided: card.doubleSided,
  });
  const { src, state } = art;
  const showArt = state === 'ready' && !!src;
  const rotated = art.rotated;
  const label = `${card.name}${card.subtitle ? `, ${card.subtitle}` : ''}`;

  return (
    <InventoryLink
      target={{ place: 'set', setKey, view: 'binder', card: card.base }}
      className={styles.item}
      aria-label={`${label}, ${variantLabel(printing.variant)}, ${formatUsd(item.price)}${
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
            fullFoil={choice.fullFoil || art.back}
          />
        )}
      </span>
      <span className={styles.caption}>
        <span className={styles.price}>{formatUsd(item.price)}</span>
        <span className={styles.name}>{label}</span>
        <span className={styles.printing}>{variantLabel(printing.variant)}</span>
      </span>
    </InventoryLink>
  );
}
