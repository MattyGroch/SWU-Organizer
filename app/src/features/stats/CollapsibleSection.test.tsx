import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';

import { CollapsibleSection } from './CollapsibleSection';

const section = (id = 'sets') => (
  <CollapsibleSection id={id} title="Playsets by set" actions={<button>Pick</button>}>
    <p>Body text</p>
  </CollapsibleSection>
);

describe('CollapsibleSection', () => {
  beforeEach(() => localStorage.clear());

  it('starts open', () => {
    render(section());
    expect(screen.getByRole('button', { name: 'Playsets by set' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.getByText('Body text')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Pick' })).toBeVisible();
  });

  it('folds away on click and hides its controls', async () => {
    render(section());
    await userEvent.click(screen.getByRole('button', { name: 'Playsets by set' }));
    expect(screen.getByRole('button', { name: 'Playsets by set' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.getByText('Body text')).not.toBeVisible();
    expect(screen.queryByRole('button', { name: 'Pick' })).toBeNull();
  });

  it('remembers what was closed, per section', async () => {
    const { unmount } = render(section());
    await userEvent.click(screen.getByRole('button', { name: 'Playsets by set' }));
    unmount();
    const again = render(section());
    expect(screen.getByText('Body text')).not.toBeVisible();
    again.unmount();
    render(section('other'));
    expect(screen.getByText('Body text')).toBeVisible();
  });

  it('opens everything when the saved state is unreadable', () => {
    localStorage.setItem('stats:closed', '{nope');
    render(section());
    expect(screen.getByText('Body text')).toBeVisible();
  });
});
