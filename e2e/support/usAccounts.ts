import type { Page } from '@playwright/test';

/**
 * Turn US accounts off for this page, as a build without the switch would (openspec
 * us-accounts-profile): every e2e build has it on, so the documents' client config is rewritten.
 * Consumer accounts stay on.
 */
export const switchUsAccountsOff = async (page: Page): Promise<void> => {
  await page.route(
    (url) => !url.pathname.startsWith('/api/') && /localhost$/.test(url.hostname),
    async (route) => {
      if (route.request().resourceType() !== 'document') {
        return route.fallback();
      }
      const response = await route.fetch();
      const body = (await response.text()).replace(
        /usAccountsEnabled:true/g,
        'usAccountsEnabled:false'
      );
      return route.fulfill({ response, body });
    }
  );
};
