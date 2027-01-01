import type { Page } from '@playwright/test';

// A client-side navigation, as a visitor clicking around would make, so the page's fetches go
// through the test's page.route mocks (a server render's calls never reach them). It waits for the
// app to hydrate before calling the router (a call before that finds no router and does nothing,
// the flaky api-fallback failure under a production build), and waits for the push to finish, so
// a slow first render of the target can't outlast the expect that follows. Nothing is returned
// from evaluate, so Playwright never has to serialise a NavigationFailure.
export const navigateClientSide = async (page: Page, path: string): Promise<void> => {
  await page.waitForFunction(() => {
    const nuxtRoot = document.querySelector('#__nuxt');
    // @ts-expect-error -- __vue_app__ is Vue's internal hook, not a typed DOM property
    return Boolean(nuxtRoot?.__vue_app__?.config?.globalProperties?.$router);
  });
  await page.evaluate(async (target) => {
    const nuxtRoot = document.querySelector('#__nuxt');
    // @ts-expect-error -- __vue_app__ is Vue's internal hook, not a typed DOM property
    const router = nuxtRoot?.__vue_app__?.config?.globalProperties?.$router;
    await router.isReady();
    await router.push(target);
  }, path);
};

// Waits until Nuxt has finished hydrating the server-rendered page (`isHydrating` goes false once
// every suspended component has hydrated). Text typed into a server-rendered input before then is
// wiped when hydration patches the input back to its empty state: the homepage search flake
// (BACKLOG, 31 Dec 2026), where `fill` read back "" once in 726 runs.
export const waitForHydration = async (page: Page): Promise<void> => {
  await page.waitForFunction(() => {
    const nuxtRoot = document.querySelector('#__nuxt');
    // @ts-expect-error -- __vue_app__ is Vue's internal hook, not a typed DOM property
    const nuxtApp = nuxtRoot?.__vue_app__?.$nuxt;
    return nuxtApp?.isHydrating === false;
  });
};
