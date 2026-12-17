import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { expect, test, type Page } from '@playwright/test';
import { noSidewaysScroll, openSources, shot, token, touchTargets } from './helpers.js';

// Settings → Sources, credential warnings (F12 T035; AC-F12-4.1, AC-F12-4.2): the card of a source says when the credential kept
// for it is a file others can read, or ends within 14 days, or has ended, and a link takes the person to that credential. The real
// service and a real file with a real mode; a mock GitHub is the source.
test.use({ reducedMotion: 'reduce' });

const DAY = 86_400_000;
let github: MockGithub;
let dir = '';
let file = '';
let sourceId = '';
let host = '';
const name = (): string => `Card ${test.info().parallelIndex}-${Date.now().toString(36)}`;

test.beforeEach(async ({ page }) => {
  github = await createMockGithub({ scenario: JSON.parse(JSON.stringify(loadScenario('default'))) });
  const url = await github.listen(0);
  host = new URL(url).host;
  dir = mkdtempSync(join(tmpdir(), 'prdash-e2e-card-'));
  file = join(dir, 'card-token');
  writeFileSync(file, 'mock-token-priya\n');
  chmodSync(file, 0o600);
  await page.goto(`/?token=${token}`); // the launch token becomes a cookie, which the requests below carry
  const added = await page.request.post('/api/v1/sources', { data: { platform: 'github', edition: 'ghes', url } });
  expect(added.ok()).toBe(true);
  sourceId = ((await added.json()) as { id: string }).id;
});
test.afterEach(async ({ page }) => {
  const listed = await page.request.get('/api/v1/credentials').then((r) => (r.ok() ? (r.json() as Promise<{ credentials: { id: string; scopeRef: string }[] }>) : { credentials: [] }), () => ({ credentials: [] as { id: string; scopeRef: string }[] }));
  for (const c of listed.credentials) if (c.scopeRef === sourceId) await page.request.post('/api/v1/credentials/remove', { data: { id: c.id } });
  await page.request.post('/api/v1/sources/remove', { data: { id: sourceId } });
  await github?.close();
  rmSync(dir, { recursive: true, force: true });
});

async function keep(page: Page, label: string, extra: { expiresAt?: number } = {}) {
  const made = await page.request.post('/api/v1/credentials', { data: { name: label, scopeRef: sourceId, purpose: 'api', kind: 'file', locator: file, ...extra } });
  expect(made.ok()).toBe(true);
  await openSources(page);
  return page.locator('.sync-panel').getByRole('listitem', { name: host });
}

test.describe('Settings → Sources: credential warnings', () => {
  test('[AC-F12-4.1] a readable token file is a warning on its source, without the path, and the link goes to the credential', async ({ page }, testInfo) => {
    chmodSync(file, 0o644);
    const label = name();
    const card = await keep(page, label);
    const warning = card.getByRole('list', { name: /Credential warnings/ });
    await expect(warning).toContainText(`The file behind ${label} can be read by anyone on this computer (mode 0644).`);
    await expect(warning).not.toContainText(dir);
    await noSidewaysScroll(page);
    await touchTargets(page);
    await shot(page, testInfo, 'source-card-permissions-warning');
    await card.getByRole('button', { name: 'Show it in Credentials' }).click();
    await expect(page.locator('.cred-panel').getByRole('listitem', { name: label })).toBeFocused();
  });

  test('[AC-F12-4.2] a credential ending in five days is a warning on the card that says how many days', async ({ page }, testInfo) => {
    const soon = name();
    const card = await keep(page, soon, { expiresAt: Date.now() + 5 * DAY });
    await expect(card.getByRole('list', { name: /Credential warnings/ })).toContainText(new RegExp(`${soon}: Expires in [45] days`));
    await noSidewaysScroll(page);
    await shot(page, testInfo, 'source-card-expiring');
  });

  test('[AC-F12-4.2] a credential that has ended is a warning on the card that says so', async ({ page }) => {
    const ended = name();
    const card = await keep(page, ended, { expiresAt: Date.now() - 2 * DAY });
    await expect(card.getByRole('list', { name: /Credential warnings/ })).toContainText(`${ended}: Expired on`);
  });

  test('[AC-F12-4.1] a fine credential leaves the card without a warning', async ({ page }) => {
    const card = await keep(page, name(), { expiresAt: Date.now() + 90 * DAY });
    await expect(card.getByText(/Signed in as/)).toBeVisible();
    await expect(card.getByRole('list', { name: /Credential warnings/ })).toHaveCount(0);
  });
});
