// US accounts (openspec us-accounts-profile, Phase 10): a second switch that only counts when the
// consumer accounts switch is on too. One place to combine them, for the server, the browser and
// the build (nuxt.config.ts reads the same two env values for the edge rules).
export type AccountSwitches = { consumerAccountsEnabled?: unknown; usAccountsEnabled?: unknown };

/** True only when both switches are on. */
export const usAccountsActive = (config: AccountSwitches): boolean =>
  config.consumerAccountsEnabled === true && config.usAccountsEnabled === true;
