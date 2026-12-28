import type { Page } from '@playwright/test';

type ClientSwitch = 'usAccountsEnabled' | 'consumerCreditsTaxEnabled';

/**
 * Turn client switches off for this page, as a build without them would: every e2e build has them
 * on, so the documents' client config is rewritten. One route does all of them, so two switches
 * can be off together. Consumer accounts stay on.
 */
export const switchOff = async (page: Page, ...switches: ClientSwitch[]): Promise<void> => {
  await page.route(
    (url) => !url.pathname.startsWith('/api/') && /localhost$/.test(url.hostname),
    async (route) => {
      if (route.request().resourceType() !== 'document') {
        return route.fallback();
      }
      const response = await route.fetch();
      const body = switches.reduce(
        (text, name) => text.replace(new RegExp(`${name}:true`, 'g'), `${name}:false`),
        await response.text()
      );
      return route.fulfill({ response, body });
    }
  );
};

/** US accounts off (openspec us-accounts-profile). */
export const switchUsAccountsOff = (page: Page): Promise<void> =>
  switchOff(page, 'usAccountsEnabled');

/** US sales tax on credits off, as at launch (openspec us-credits). */
export const switchCreditsTaxOff = (page: Page): Promise<void> =>
  switchOff(page, 'consumerCreditsTaxEnabled');
