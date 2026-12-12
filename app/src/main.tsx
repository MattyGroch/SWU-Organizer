import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { db } from './data/db';
import { installChangeLog, pruneChangeLog } from './data/changeLog';
import { startLedger } from './data/ledger';
import { ensureDailyPoint } from './data/restorePoints';
import { startInstanceWatch, storageHealth } from './data/storageHealth';
import { startSync } from './data/sync';
import { SyncProvider } from './features/account/SyncProvider';
import { buildRouter } from './router';
import { ToastProvider } from './ui/Toasts';
import './styles/global.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Set data is static between CI data refreshes; refetching on every window focus
      // would re-parse megabytes of JSON for nothing.
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

const router = buildRouter(queryClient);

// Queues local writes from the first paint. Nothing is transmitted until sign-in, but
// queued writes persist, so an offline session loses nothing.
const sync = startSync(queryClient);

// Keeps the master ledger (docs/ledger-v3.md) current. It is derived from the collection
// and decks, so it never holds anything they don't.
startLedger();

// Logs what changes in the collection and decks, for the History page. Local only.
installChangeLog();
// Keeps a restore point from the last day, so there is always something recent to go back
// to (see the Restore points dialog), and trims the change log. Local only, and a failure
// here must never stop the app.
void db
  .open()
  .then(() => Promise.all([ensureDailyPoint(), pruneChangeLog()]))
  .catch(() => {});

// Opening can wait forever too (another copy of the app blocking it), so it is watched
// like any request. A failed open surfaces at the first query; only the wait matters here.
void storageHealth.track(db.open()).catch(() => {});
startInstanceWatch(storageHealth);

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root element');

// The service worker makes the installed app open and scan offline. Production only: in
// development it would serve stale modules over Vite's live reload.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((error: unknown) => {
      console.warn('Service worker registration failed', error);
    });
  });
}

createRoot(container).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <SyncProvider bundle={sync}>
          <RouterProvider router={router} />
        </SyncProvider>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
