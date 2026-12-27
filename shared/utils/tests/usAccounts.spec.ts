import { describe, expect, it } from 'vitest';
import { usAccountsActive } from '../usAccounts';

describe('usAccountsActive', () => {
  it('is on only when both switches are on', () => {
    expect(usAccountsActive({ consumerAccountsEnabled: true, usAccountsEnabled: true })).toBe(true);
    expect(usAccountsActive({ consumerAccountsEnabled: true, usAccountsEnabled: false })).toBe(
      false
    );
    expect(usAccountsActive({ consumerAccountsEnabled: false, usAccountsEnabled: true })).toBe(
      false
    );
    expect(usAccountsActive({})).toBe(false);
  });

  it('ignores truthy values that are not true', () => {
    expect(usAccountsActive({ consumerAccountsEnabled: 'true', usAccountsEnabled: 'true' })).toBe(
      false
    );
  });
});
