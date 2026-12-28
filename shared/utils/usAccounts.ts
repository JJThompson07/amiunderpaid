// US accounts (openspec us-accounts-profile, Phase 10): a second switch that only counts when the
// consumer accounts switch is on too. One place to combine them, for the server, the browser and
// the build (nuxt.config.ts reads the same two env values for the edge rules).
export type AccountSwitches = {
  consumerAccountsEnabled?: unknown;
  usAccountsEnabled?: unknown;
  /** US sales tax on credits (openspec us-credits). */
  consumerCreditsTaxEnabled?: unknown;
};

/** True only when both switches are on. */
export const usAccountsActive = (config: AccountSwitches): boolean =>
  config.consumerAccountsEnabled === true && config.usAccountsEnabled === true;

/**
 * True only when US accounts are active and the credits sales tax switch is on too (openspec
 * us-credits). Off at launch: the states to register in are checked with an accountant first.
 */
export const consumerCreditsTaxActive = (config: AccountSwitches): boolean =>
  usAccountsActive(config) && config.consumerCreditsTaxEnabled === true;
