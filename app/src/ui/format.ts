/** Shared display formatting. Kept out of component files so fast refresh stays intact. */

export function formatUsd(value: number): string {
  return value.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 2,
  });
}

/** Page 1 stands alone; every later spread shows a facing pair, like the real binder. */
export function spreadLabel(spread: number): string {
  if (spread <= 0) return 'Page 1';
  const left = 2 + (spread - 1) * 2;
  return `Pages ${left}/${left + 1}`;
}

/** A local `YYYY-MM-DD` as "Feb 12, 2027". */
export function formatDay(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y ?? 0, (m ?? 1) - 1, d ?? 1).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

/** "Feb 12, 2027 (in 45 days)", or "(tomorrow)" for the last day. */
export function rotationWhen(effective: string, daysAway: number): string {
  return `${formatDay(effective)} (${daysAway === 1 ? 'tomorrow' : `in ${daysAway} days`})`;
}
