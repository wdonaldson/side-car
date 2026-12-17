import { expect, type Page } from '@playwright/test';

export const token = process.env.PRDASH_TOKEN ?? 'e2e-launch-token';

/** Lands on the Focus tab over the dev fixture. */
export const open = async (page: Page): Promise<void> => {
  await page.goto(`/?token=${token}#tab=focus`);
  await expect(page.getByRole('heading', { level: 1, name: 'Focus' })).toBeVisible();
};
