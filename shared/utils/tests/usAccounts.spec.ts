import { describe, expect, it } from 'vitest';
import { consumerCreditsTaxActive, usAccountsActive } from '../usAccounts';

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

describe('consumerCreditsTaxActive', () => {
  const on = { consumerAccountsEnabled: true, usAccountsEnabled: true };

  it('is on only when all three switches are on', () => {
    expect(consumerCreditsTaxActive({ ...on, consumerCreditsTaxEnabled: true })).toBe(true);
    expect(consumerCreditsTaxActive({ ...on, consumerCreditsTaxEnabled: false })).toBe(false);
    expect(consumerCreditsTaxActive(on)).toBe(false);
    expect(
      consumerCreditsTaxActive({ ...on, usAccountsEnabled: false, consumerCreditsTaxEnabled: true })
    ).toBe(false);
    expect(
      consumerCreditsTaxActive({
        ...on,
        consumerAccountsEnabled: false,
        consumerCreditsTaxEnabled: true
      })
    ).toBe(false);
  });

  it('ignores truthy values that are not true', () => {
    expect(consumerCreditsTaxActive({ ...on, consumerCreditsTaxEnabled: 'true' })).toBe(false);
  });
});
