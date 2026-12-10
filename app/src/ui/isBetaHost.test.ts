import { describe, expect, it } from 'vitest';

import { isBetaHost } from './isBetaHost';

describe('isBetaHost', () => {
  it('is true only for the beta subdomain', () => {
    expect(isBetaHost('swu-beta.mattyflix.com')).toBe(true);
    expect(isBetaHost('swu.mattyflix.com')).toBe(false);
    expect(isBetaHost('localhost')).toBe(false);
    expect(isBetaHost('notswu-beta.example.com')).toBe(false);
  });
});
