import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';

import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

import { resetLastPlaceForTests } from '~/features/inventory/lastPlace';

// Testing Library only auto-cleans when vitest runs with `globals: true`. This config
// does not, so unmount explicitly — otherwise every render accumulates in the document
// and queries start matching elements from previous tests.
afterEach(cleanup);

// The Inventory tab remembers where it was left, in memory and in localStorage; each test
// starts from a fresh app.
afterEach(() => {
  resetLastPlaceForTests();
  try {
    localStorage.clear();
  } catch {
    // No storage in this environment.
  }
});

// jsdom implements no layout, so `scrollIntoView` is absent entirely. Components that
// keep a focused item visible would throw without it; tests that care about the call
// spy on this stub.
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = function scrollIntoView() {};
}

// jsdom implements <dialog> but not its modal API.
HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) {
  if (!this.open) return;
  this.open = false;
  this.dispatchEvent(new Event('close'));
};
