const RELEASES = 'https://github.com/MattyGroch/SWU-Organizer/releases/tag/';

/**
 * What the footer says about a build. CI stamps `VITE_APP_VERSION` into the image: the
 * release tag (`v2.2.1`) for a tagged build, `main-<commit>` for beta, nothing on a dev
 * machine. A release tag links to its release notes.
 */
export function versionLabel(raw: string | undefined): { text: string; href?: string } {
  const version = raw?.trim();
  if (!version) return { text: 'dev build' };
  return /^v\d+\.\d+\.\d+/.test(version)
    ? { text: version, href: `${RELEASES}${version}` }
    : { text: version };
}

export const APP_VERSION = versionLabel(import.meta.env.VITE_APP_VERSION);
