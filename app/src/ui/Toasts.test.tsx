import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useToast } from './toastContext';
import { ToastProvider } from './Toasts';

function Raise() {
  const toast = useToast();
  return <button onClick={() => toast({ message: 'Saved', tone: 'success' })}>raise</button>;
}

describe('ToastProvider', () => {
  afterEach(() => vi.useRealTimers());

  it('leaves no timer running once it unmounts, so none fires into a torn-down window', () => {
    vi.useFakeTimers();
    const { getByText, unmount } = render(
      <ToastProvider>
        <Raise />
      </ToastProvider>,
    );
    act(() => getByText('raise').click());
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
