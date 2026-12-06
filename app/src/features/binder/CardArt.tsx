import { useState, type CSSProperties } from 'react';

import { useLeaderBackArt } from '~/data/binderSettings';
import { resolveArt } from '~/domain/artSelection';
import type { CatalogCard } from '~/domain/catalog';
import type { SetKey } from '~/domain/types';

import binder from './BinderCell.module.css';
import styles from './CardArt.module.css';

type Props = {
  setKey: SetKey;
  /** The printing number whose picture is shown. */
  num: string;
  /** The card's catalog entry, for its type; undefined shows the front as-is. */
  card: CatalogCard | undefined;
  /** Sizes the frame (width, radius); the frame itself is always 5:7. */
  className?: string;
};

/**
 * A card picture in a portrait 5:7 frame, for screens that don't cache art through
 * `useCardImage`. Landscape Leaders and Bases are turned upright to fill the frame, like
 * the binder pocket does; with the "prefer leader back art" setting a Leader shows its
 * portrait back, falling back to the front if that image won't load.
 */
export function CardArt({ setKey, num, card, className }: Props) {
  const preferBack = useLeaderBackArt();
  const art = resolveArt({
    setKey,
    num,
    type: card?.type,
    doubleSided: card?.doubleSided,
    preferBack,
  });
  const [failedUrl, setFailedUrl] = useState<string>();
  // A back that failed to load gives way to the front.
  const shown =
    art.back && failedUrl === art.url
      ? resolveArt({ setKey, num, type: card?.type, preferBack: false })
      : art;

  return (
    <span
      className={`${styles.frame} ${className ?? ''}`}
      style={{ '--pocket-w': 5, '--pocket-h': 7 } as CSSProperties}
    >
      <img
        key={shown.url}
        src={shown.url}
        alt=""
        className={binder.art}
        data-rotated={shown.rotated}
        onError={() => setFailedUrl(art.url)}
      />
    </span>
  );
}
