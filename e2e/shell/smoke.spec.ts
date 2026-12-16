import { expect, test } from '@playwright/test';

const token = process.env.PRDASH_TOKEN ?? 'e2e-launch-token';

// Proves the wiring (AC-F00-8.2): a generated per-section project reaches the local service at its viewport.
test.describe('shell smoke @AC-F00-8.2', () => {
  test('the service refuses a request without the launch token', async ({ request }) => {
    expect((await request.get('/')).status()).toBe(401);
  });

  test('opens the shell with the launch token and fits the viewport', async ({ page }) => {
    await page.goto(`/?token=${token}`);
    await expect(page).toHaveTitle('PR Review Dash');
    await expect(page.getByText('Nothing to review yet')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
