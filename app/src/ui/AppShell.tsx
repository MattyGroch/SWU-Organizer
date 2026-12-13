import { Link } from '@tanstack/react-router';
import { type ReactNode } from 'react';

import { AccountMenu } from '~/features/account/AccountMenu';
import { FirstSyncDialog } from '~/features/account/FirstSyncDialog';
import { useIntakeCount, useOrphanCount, useUnhousedCount } from '~/features/intake/useIntake';

import styles from './AppShell.module.css';
import { StorageBanner } from './StorageBanner';
import { APP_VERSION } from './appVersion';
import { isBetaHost } from './isBetaHost';
import { usePublishedHeight } from './usePublishedHeight';

export function AppShell({ children }: { children: ReactNode }) {
  const beta = isBetaHost();
  const queued = useIntakeCount();
  const orphans = useOrphanCount();
  const unhoused = useUnhousedCount();
  const waiting = queued + orphans + unhoused;
  const needHome = orphans + unhoused;
  // The binder's selected-card panel and the inventory sub-nav pin just below the header.
  const header = usePublishedHeight<HTMLElement>('--app-header-height');
  return (
    <div className={styles.shell}>
      <header
        ref={header}
        className={beta ? `${styles.header} ${styles.headerBeta}` : styles.header}
      >
        <h1 className={styles.title}>
          SWU Organizer
          {beta && (
            <span
              className={styles.beta}
              title="Beta: your changes sync to the beta database, not production."
            >
              BETA
            </span>
          )}
        </h1>
        <nav className={styles.nav} aria-label="Main">
          <Link to="/inventory" className={styles.navLink} activeProps={{ 'aria-current': 'page' }}>
            Inventory
          </Link>
          <Link to="/decks" className={styles.navLink} activeProps={{ 'aria-current': 'page' }}>
            Decks
          </Link>
          <Link to="/intake" className={styles.navLink} activeProps={{ 'aria-current': 'page' }}>
            Intake
            {waiting > 0 && (
              <span
                className={styles.count}
                aria-label={
                  needHome > 0
                    ? `, ${queued} cards waiting, ${needHome} cards need a home`
                    : `, ${queued} cards waiting`
                }
              >
                {waiting}
              </span>
            )}
          </Link>
          <Link to="/scan" className={styles.navLink} activeProps={{ 'aria-current': 'page' }}>
            Scan
          </Link>
        </nav>
        <div className={styles.account}>
          <AccountMenu />
        </div>
        <StorageBanner />
      </header>
      <FirstSyncDialog />
      <main className={styles.main}>{children}</main>
      <footer className={styles.footer}>
        SWU Organizer{' '}
        {APP_VERSION.href ? (
          <a href={APP_VERSION.href} target="_blank" rel="noreferrer" title="Release notes">
            {APP_VERSION.text}
          </a>
        ) : (
          <span>{APP_VERSION.text}</span>
        )}
      </footer>
    </div>
  );
}
