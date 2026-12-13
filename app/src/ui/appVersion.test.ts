import { describe, expect, it } from 'vitest';

import { versionLabel } from './appVersion';

describe('versionLabel', () => {
  it('links a release tag to its notes', () => {
    expect(versionLabel('v2.2.1')).toEqual({
      text: 'v2.2.1',
      href: 'https://github.com/MattyGroch/SWU-Organizer/releases/tag/v2.2.1',
    });
  });

  it('shows a beta build as it is, without a link', () => {
    expect(versionLabel('main-e69f3a0')).toEqual({ text: 'main-e69f3a0' });
  });

  it('calls a build with no stamp a dev build', () => {
    expect(versionLabel(undefined)).toEqual({ text: 'dev build' });
    expect(versionLabel('  ')).toEqual({ text: 'dev build' });
  });
});
