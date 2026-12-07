import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';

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

const CAROUSEL_QUERY = '(max-width: 1099.98px)';
const GLIDE_PX_PER_SEC = 40;
const PAUSE_AFTER_TOUCH_MS = 5000;

/** `matchMedia` is missing in some environments (jsdom); treat those as wide. */
function mediaQuery(query: string): MediaQueryList | null {
  return typeof window.matchMedia === 'function' ? window.matchMedia(query) : null;
}

function useIsCarousel(): boolean {
  const [narrow, setNarrow] = useState(() => mediaQuery(CAROUSEL_QUERY)?.matches ?? false);
  useEffect(() => {
    const mq = mediaQuery(CAROUSEL_QUERY);
    if (!mq) return;
    const on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return narrow;
}

/**
 * Narrow screens show the case as an endless carousel: three copies of the cards sit side by
 * side with a divider between each pass, and the scroll position jumps a whole copy whenever it
 * drifts out of the middle one, so it loops in both directions. It drifts slowly and constantly
 * on its own, and touch, wheel, hover or focus pauses it so it never fights the user.
 */
function useCarousel(
  ref: React.RefObject<HTMLUListElement | null>,
  active: boolean,
  count: number,
) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !active || count === 0) return;
    const kids = () => Array.from(el.children) as HTMLElement[];
    const centred = (k: HTMLElement) => k.offsetLeft - (el.clientWidth - k.offsetWidth) / 2;
    // One pass = the distance between the same card in neighbouring copies (divider included).
    const passWidth = () => centred(kids()[count + 1]!) - centred(kids()[0]!);
    const home = () => centred(kids()[count + 1]!);

    el.scrollLeft = home();
    let pos = el.scrollLeft;

    const reduced = mediaQuery('(prefers-reduced-motion: reduce)')?.matches ?? false;
    let held = false;
    let hovering = false;
    let pausedUntil = 0;
    const paused = () => held || hovering || Date.now() < pausedUntil || document.hidden;
    const release = () => {
      held = false;
      pausedUntil = Date.now() + PAUSE_AFTER_TOUCH_MS;
    };
    const hold = () => {
      held = true;
    };
    const bump = () => {
      pausedUntil = Date.now() + PAUSE_AFTER_TOUCH_MS;
    };

    /** Jump a whole pass so the position stays within half a pass of the middle copy. */
    const wrap = () => {
      const w = passWidth();
      const rel = el.scrollLeft - home();
      if (rel < -w / 2) el.scrollLeft += w;
      else if (rel >= w / 2) el.scrollLeft -= w;
    };

    let settle = 0;
    const onScroll = () => {
      window.clearTimeout(settle);
      settle = window.setTimeout(() => {
        // While gliding the animation loop does its own wrapping.
        if (paused()) wrap();
      }, 120);
    };

    // Constant slow drift, tracked in a float so sub-pixel steps accumulate.
    let raf = 0;
    let last = 0;
    let wasPaused = false;
    const glide = (t: number) => {
      raf = requestAnimationFrame(glide);
      const dt = Math.min(t - last, 100) / 1000;
      last = t;
      if (paused()) {
        wasPaused = true;
        return;
      }
      if (wasPaused) {
        pos = el.scrollLeft;
        wasPaused = false;
      }
      pos += GLIDE_PX_PER_SEC * dt;
      const w = passWidth();
      if (pos - home() >= w / 2) pos -= w;
      el.scrollLeft = pos;
    };

    if (!reduced) raf = requestAnimationFrame(glide);

    const enter = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') hovering = true;
    };
    const leave = () => {
      hovering = false;
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('touchstart', hold, { passive: true });
    el.addEventListener('touchend', release);
    el.addEventListener('touchcancel', release);
    el.addEventListener('wheel', bump, { passive: true });
    el.addEventListener('focusin', bump);
    el.addEventListener('pointerenter', enter);
    el.addEventListener('pointerleave', leave);
    return () => {
      window.clearTimeout(settle);
      cancelAnimationFrame(raf);
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('touchstart', hold);
      el.removeEventListener('touchend', release);
      el.removeEventListener('touchcancel', release);
      el.removeEventListener('wheel', bump);
      el.removeEventListener('focusin', bump);
      el.removeEventListener('pointerenter', enter);
      el.removeEventListener('pointerleave', leave);
    };
  }, [ref, active, count]);
}

/** The collection's most valuable printings, as the binder would show them. */
export function DisplayCase({ cards }: { cards: readonly DisplayCard[] }) {
  const ref = useRef<HTMLUListElement>(null);
  const carousel = useIsCarousel();
  useCarousel(ref, carousel, cards.length);
  // The carousel loops over three copies; only the middle one is real for keyboards and readers.
  const copies = carousel ? [0, 1, 2] : [1];
  return (
    <ul className={styles.case} ref={ref}>
      {copies.map((copy) => (
        <Fragment key={copy}>
          {copy > 0 && carousel && (
            <li className={styles.divider} data-divider aria-hidden="true" />
          )}
          {cards.map((item) => (
            <li
              key={`${item.setKey}-${item.printing.num}`}
              inert={copy !== 1}
              aria-hidden={copy !== 1 || undefined}
            >
              <DisplayItem item={item} />
            </li>
          ))}
        </Fragment>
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
