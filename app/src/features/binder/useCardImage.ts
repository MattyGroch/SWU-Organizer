import { useEffect, useState } from 'react';

import { useLeaderBackArt } from '~/data/binderSettings';
import { getCardImage, objectUrlFor } from '~/data/images';
import { resolveArt } from '~/domain/artSelection';
import type { SetKey } from '~/domain/types';

export type CardImageState = 'loading' | 'ready' | 'unavailable';

/**
 * Resolves a card image to a displayable URL, fetching and caching on first use.
 *
 * Returns `unavailable` rather than throwing when the image cannot be had, so the cell
 * falls back to its text layout instead of leaving a hole in the binder.
 */
export function useCardImage(url: string | undefined): {
  src: string | undefined;
  state: CardImageState;
} {
  const [src, setSrc] = useState<string>();
  const [state, setState] = useState<CardImageState>(url ? 'loading' : 'unavailable');

  useEffect(() => {
    if (!url) {
      setSrc(undefined);
      setState('unavailable');
      return;
    }

    let cancelled = false;
    setState('loading');

    void getCardImage(url).then((blob) => {
      if (cancelled) return;
      if (!blob) {
        setSrc(undefined);
        setState('unavailable');
        return;
      }
      setSrc(objectUrlFor(url, blob));
      setState('ready');
    });

    return () => {
      cancelled = true;
    };
  }, [url]);

  return { src, state };
}

/**
 * A card's picture as it should be shown: the Leader's portrait back when preferred, else
 * the front. If a back cannot be had, falls back to the front (turned, being landscape) so a
 * missing back never costs a card its art.
 */
export function useCardArt(input: {
  setKey: SetKey;
  /** The printing number whose picture is shown; undefined shows no art. */
  num: string | undefined;
  type: string | undefined;
  doubleSided?: boolean;
}): { src: string | undefined; state: CardImageState; rotated: boolean; back: boolean } {
  const preferBack = useLeaderBackArt();
  const wanted = input.num ? resolveArt({ ...input, num: input.num, preferBack }) : undefined;
  const wantedImage = useCardImage(wanted?.url);

  const backFailed = !!wanted?.back && wantedImage.state === 'unavailable';
  const front = input.num ? resolveArt({ ...input, num: input.num, preferBack: false }) : undefined;
  const frontImage = useCardImage(backFailed ? front?.url : undefined);

  if (backFailed && front) return { ...frontImage, rotated: front.rotated, back: false };
  return { ...wantedImage, rotated: wanted?.rotated ?? false, back: wanted?.back ?? false };
}
