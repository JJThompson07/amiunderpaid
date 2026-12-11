import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const ALL_ROLES = {
  mode: 'all',
  dataYear: 2026,
  nationalMedian: 39039,
  areas: { E09000001: 61000, E06000001: 31000 }
};

const ROLE = {
  mode: 'role',
  soc: '2134',
  title: 'Programmers and software development professionals',
  dataYear: 2026,
  national: { median: 60000, p25: 45000, p75: 78000 },
  regions: [
    { gss: 'E12000007', name: 'London', median: 78629, p25: 60000, p75: 98000, basis: 'regional' },
    {
      gss: 'E12000002',
      name: 'North West',
      median: 52000,
      p25: null,
      p75: null,
      basis: 'regional-estimated'
    },
    {
      gss: 'N92000002',
      name: 'Northern Ireland',
      median: null,
      p25: null,
      p75: null,
      basis: 'national'
    }
  ]
};

const ROLE_LABEL = 'Software developer (Programmers and software development professionals)';

const mockRoutes = async (page: Page): Promise<void> => {
  await page.route('**/api/explorer/regions**', async (route) => {
    const soc = new URL(route.request().url()).searchParams.get('soc');
    await route.fulfill({ status: 200, json: soc === '2134' ? ROLE : ALL_ROLES });
  });
  // the role picker searches the UK job-title index straight from the browser
  await page.route(/algolia\.net|algolianet\.com/, async (route) => {
    await route.fulfill({
      status: 200,
      json: {
        hits: [
          {
            objectID: 'uk-2134',
            title: 'Software developer',
            group: 'Programmers and software development professionals',
            soc: '2134'
          }
        ],
        nbHits: 1,
        page: 0,
        nbPages: 1,
        hitsPerPage: 100,
        processingTimeMS: 1,
        query: 'software',
        params: ''
      }
    });
  });
  // CI runs e2e against a production build, so never let a test reach the real GA property
  await page.route(/google-analytics\.com|googletagmanager\.com/, (route) => route.abort());
};

// client-side navigation from a hydrated page, so the mocked fetches are used (SSR fetches
// never pass through the browser, see e2e/job-search.spec.ts)
const navigateClientSide = async (page: Page, path: string): Promise<void> => {
  // Wait for the push itself to finish: on a cold server the router compiles /explorer and its
  // map first, which can outlast the 5s expect that follows a fire-and-forget push (the flaky
  // failure in BACKLOG.md). The waitForFunction covers a call made before hydration. Nothing is
  // returned from evaluate, so Playwright never has to serialise a NavigationFailure.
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

test.describe('Regional pay explorer', () => {
  test.beforeEach(async ({ page }) => {
    await mockRoutes(page);
    await page.goto('/');
    await expect(page.locator('h1').first()).toContainText('Am I Underpaid');
    // Declining answers the banner and keeps analytics consent off for the run
    await page.getByRole('button', { name: 'Decline' }).click();
    await navigateClientSide(page, '/explorer');
    await expect(page.getByTestId('explorer-heading')).toContainText('All roles');
  });

  test('picking a role puts its SOC in the URL and marks estimated regions', async ({ page }) => {
    await page.getByTestId('explorer-role-input').locator('input').fill('software');
    await page.getByRole('button', { name: ROLE_LABEL }).click();

    await expect(page).toHaveURL(/\/explorer\?soc=2134$/);
    await expect(page.getByTestId('explorer-heading')).toContainText(
      'Programmers and software development professionals'
    );
    const legend = page.getByTestId('explorer-legend');
    await expect(legend).toContainText('Estimated');
    await expect(legend).toContainText('No regional figure');

    const sample = page.getByTestId('explorer-api-sample');
    await expect(sample).toContainText('soc=2134&location=London');
    await expect(sample).toContainText('"regionalBasis": "regional"');
  });

  test('"Try it live" goes to the developer playground', async ({ page }) => {
    await expect(page.getByTestId('explorer-try-live')).toHaveAttribute(
      'href',
      // exactly production in CI (a production build), the local host locally (nuxt dev), so a
      // dev link leaking into a production build fails CI (shared/utils/crossBrand.ts)
      `${process.env.CI ? 'https://www.benchmarkmyrole.com' : 'http://bmr.localhost:3000'}/playground?utm_source=amiunderpaid&utm_medium=explorer`
    );
  });
});

test('says so, instead of leaving a blank box, when the map boundaries fail to load', async ({
  page
}) => {
  await mockRoutes(page);
  await page.route('**/geo/*.json', (route) => route.abort());
  await page.goto('/');
  await expect(page.locator('h1').first()).toContainText('Am I Underpaid');
  await page.getByRole('button', { name: 'Decline' }).click();
  await navigateClientSide(page, '/explorer');

  await expect(page.getByTestId('explorer-map-error')).toContainText("couldn't load pay data");
});

test('clears the map error when going back to a map that did load', async ({ page }) => {
  await mockRoutes(page);
  // only the role map's region boundaries fail
  await page.route('**/geo/uk-regions-2025.json', (route) => route.abort());
  await page.goto('/');
  await expect(page.locator('h1').first()).toContainText('Am I Underpaid');
  await page.getByRole('button', { name: 'Decline' }).click();
  await navigateClientSide(page, '/explorer');
  await expect(page.getByTestId('explorer-heading')).toContainText('All roles');

  await page.getByTestId('explorer-role-input').locator('input').fill('software');
  await page.getByRole('button', { name: ROLE_LABEL }).click();
  await expect(page.getByTestId('explorer-map-error')).toBeVisible();

  await navigateClientSide(page, '/explorer');
  await expect(page.getByTestId('explorer-heading')).toContainText('All roles');
  await expect(page.getByTestId('explorer-map-error')).toBeHidden();
});
