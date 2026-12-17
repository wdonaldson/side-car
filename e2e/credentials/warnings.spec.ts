import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { openCredentials, panel, shot } from './helpers.js';

// Settings → Credentials, warnings (F12 T019 to T021; AC-F12-4.1, AC-F12-4.2): a token file others can read is a warning with the
// mode and the fix, and it clears when the file is fixed; a credential that ends within 14 days says how many days, and one that has
// ended says so. A real file with a real mode, read by the real service on fixtures.
test.use({ reducedMotion: 'reduce' });

let dir = '';
let file = '';
let scope = '';
let name = '';
const DAY = 86_400_000;

test.beforeEach(() => {
  const info = test.info();
  dir = mkdtempSync(join(tmpdir(), 'prdash-e2e-warn-'));
  file = join(dir, 'e2e-token');
  writeFileSync(file, 'mock-token-priya\n');
  chmodSync(file, 0o600);
  scope = `gh:warn-${info.project.name.replace('credentials-', '')}-${info.parallelIndex}-${Date.now().toString(36)}.contoso.test`;
  name = `Warn ${info.parallelIndex}-${Date.now().toString(36)}`;
});
test.afterEach(async ({ page }) => {
  const listed = await page.request.get('/api/v1/credentials').then((r) => (r.ok() ? (r.json() as Promise<{ credentials: { id: string; scopeRef: string }[] }>) : { credentials: [] }), () => ({ credentials: [] as { id: string; scopeRef: string }[] }));
  for (const c of listed.credentials) if (c.scopeRef === scope) await page.request.post('/api/v1/credentials/remove', { data: { id: c.id } });
  rmSync(dir, { recursive: true, force: true });
});

async function add(page: Page, extra: { expiresAt?: number } = {}) {
  await openCredentials(page);
  const made = await page.request.post('/api/v1/credentials', { data: { name, scopeRef: scope, purpose: 'api', kind: 'file', locator: file, ...extra } });
  expect(made.ok()).toBe(true);
  await page.reload();
  const row = panel(page).getByRole('listitem', { name });
  await expect(row).toBeVisible();
  return row;
}

test.describe('Settings → Credentials: warnings', () => {
  test('[AC-F12-4.1] a file only its owner can read has no warning', async ({ page }) => {
    const row = await add(page);
    await expect(row.getByRole('note')).toHaveCount(0);
  });

  test('[AC-F12-4.1] a file others can read is a warning with the mode and the fix, and clears when it is fixed', async ({ page }, testInfo) => {
    chmodSync(file, 0o644);
    const row = await add(page);
    await expect(row.getByRole('note')).toContainText('Anyone on this computer can read this file (mode 0644). Make it readable by you only: chmod 600 e2e-token.');
    await expect(row.getByRole('note')).not.toContainText(dir);
    await shot(page, testInfo, 'AC-F12-4.1', 'credentials-permissions-warning');
    chmodSync(file, 0o600);
    await page.reload();
    await expect(panel(page).getByRole('listitem', { name }).getByRole('note')).toHaveCount(0);
  });

  test('[AC-F12-4.1] a file others in the group can read says so', async ({ page }) => {
    chmodSync(file, 0o640);
    const row = await add(page);
    await expect(row.getByRole('note')).toContainText('Others in your group can read this file (mode 0640).');
  });

  test('[AC-F12-4.2] a credential ending in five days is a warning that says how many days', async ({ page }, testInfo) => {
    const row = await add(page, { expiresAt: Date.now() + 5 * DAY });
    const expires = row.locator('dd[data-tone="warning"]');
    await expect(expires).toContainText(/Expires in [45] days/);
    await shot(page, testInfo, 'AC-F12-4.2', 'credentials-expiring');
  });

  test('[AC-F12-4.2] a credential that has ended says so, and one far off says nothing alarming', async ({ page }) => {
    const row = await add(page, { expiresAt: Date.now() - 2 * DAY });
    await expect(row.locator('dd[data-tone="danger"]')).toContainText(/Expired on/);
    await panel(page).getByRole('button', { name: `Remove ${name}` }).click();
    await page.getByRole('button', { name: /^Remove/ }).last().click();
    const far = await add(page, { expiresAt: Date.now() + 90 * DAY });
    await expect(far.locator('dd[data-tone="warning"]')).toHaveCount(0);
    await expect(far.locator('dd[data-tone="danger"]')).toHaveCount(0);
  });
});
