import { expect } from '@playwright/test';
import type { Locator } from '@playwright/test';

/**
 * Picks `value` (`YYYY-MM`) in an AmIInputMonth whose field has `testId`: opens it, steps the
 * year arrows to the right year, then clicks the month.
 */
export const pickMonth = async (scope: Locator, testId: string, value: string): Promise<void> => {
  const year = Number(value.slice(0, 4));
  await scope.getByTestId(testId).click();
  const shownYear = scope.getByTestId(`${testId}-year`);
  await expect(shownYear).toBeVisible();
  for (let shown = Number(await shownYear.textContent()); shown !== year;) {
    await scope.getByTestId(`${testId}-year-${shown > year ? 'previous' : 'next'}`).click();
    shown += shown > year ? -1 : 1;
    await expect(shownYear).toHaveText(String(shown));
  }
  await scope.getByTestId(`${testId}-month-${value.slice(5)}`).click();
  await expect(scope.getByTestId(`${testId}-panel`)).toHaveCount(0);
};
