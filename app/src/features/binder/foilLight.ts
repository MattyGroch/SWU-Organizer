import type { PointerEvent } from 'react';

/*
 * The foil light follows the pointer. Written straight to the element's style rather than
 * through state, so moving the mouse over a card never re-renders it. `data-tracking`
 * stops the idle drift animation, which would otherwise win over the inline values.
 */
export function trackFoilLight(event: PointerEvent<HTMLElement>) {
  if (event.pointerType !== 'mouse') return;
  const el = event.currentTarget;
  const box = el.getBoundingClientRect();
  el.style.setProperty('--mx', `${((event.clientX - box.left) / box.width) * 100}%`);
  el.style.setProperty('--my', `${((event.clientY - box.top) / box.height) * 100}%`);
  el.dataset.tracking = 'true';
}

export function releaseFoilLight(event: PointerEvent<HTMLElement>) {
  const el = event.currentTarget;
  el.style.removeProperty('--mx');
  el.style.removeProperty('--my');
  delete el.dataset.tracking;
}
