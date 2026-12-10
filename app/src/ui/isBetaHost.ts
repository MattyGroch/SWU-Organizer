/** Whether the app is being served from the beta site (swu-beta.…), not production. */
export function isBetaHost(hostname: string = window.location.hostname): boolean {
  return hostname.startsWith('swu-beta.');
}
