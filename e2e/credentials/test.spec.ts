import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { expect, test, type Page } from '@playwright/test';
import { openCredentials, panel, shot } from './helpers.js';

// Settings → Credentials, the Test button (F12 T016, T018; AC-F12-2.1): a mock GitHub of the test's own is made to fail in each
// way a person meets, and the panel says what is wrong in one sentence and what to do. The token file holds a mock-shaped value,
// which the mock accepts; no real token is involved.
test.use({ reducedMotion: 'reduce' });

let github: MockGithub;
let url = '';
let dir = '';
let sourceId = '';
/** The service is shared by every test of the run: each test's credential has a name of its own. */
let name = '';

test.beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'prdash-e2e-test-'));
  github = await createMockGithub({ scenario: JSON.parse(JSON.stringify(loadScenario('default'))) as never });
  url = await github.listen(0);
  name = `Contoso token ${new URL(url).port}`;
});
test.afterEach(async ({ page }) => {
  if (sourceId !== '') {
    const listed = await page.request.get('/api/v1/credentials').then((r) => (r.ok() ? (r.json() as Promise<{ credentials: { id: string; scopeRef: string }[] }>) : { credentials: [] }), () => ({ credentials: [] as { id: string; scopeRef: string }[] }));
    for (const c of listed.credentials) if (c.scopeRef === sourceId) await page.request.post('/api/v1/credentials/remove', { data: { id: c.id } });
    await page.request.post('/api/v1/sources/remove', { data: { id: sourceId } });
  }
  sourceId = '';
  await github.close();
  rmSync(dir, { recursive: true, force: true });
});

/** A source on this test's mock, with a credential that names a token file; the page is then opened on Credentials. */
async function setUp(page: Page) {
  await openCredentials(page);
  const added = await page.request.post('/api/v1/sources', { data: { platform: 'github', edition: 'ghes', url } });
  expect(added.ok()).toBe(true);
  sourceId = ((await added.json()) as { id: string }).id;
  const file = join(dir, 'token');
  writeFileSync(file, 'mock-token-priya\n', { mode: 0o600 });
  const made = await page.request.post('/api/v1/credentials', { data: { name, scopeRef: sourceId, purpose: 'api', kind: 'file', locator: file } });
  expect(made.ok()).toBe(true);
}

async function runTest(page: Page) {
  await page.reload();
  await expect(panel(page).getByRole('listitem', { name })).toBeVisible();
  await panel(page).getByRole('button', { name: `Test ${name}` }).click();
  return panel(page).getByRole('list', { name: `Test of ${name}` });
}

test.describe('Settings → Credentials: Test', () => {
  test('[AC-F12-2.1] a token that works says who it signs in as', async ({ page }) => {
    await setUp(page);
    const checks = await runTest(page);
    await expect(checks).toContainText('Signed in as');
    await expect(checks).not.toContainText('Failed');
  });

  test('[AC-F12-2.1] an expired token is rejected, and the panel says to renew it', async ({ page }, testInfo) => {
    await setUp(page);
    github.faults.add({ kind: 'expired-token' });
    const checks = await runTest(page);
    await expect(checks).toContainText('The platform rejected this credential.');
    await expect(checks).toContainText('Renew the token, update where it is kept, then Test again.');
    await expect(panel(page).getByText(/Last tested just now: The platform rejected this credential\./)).toBeVisible();
    await shot(page, testInfo, 'AC-F12-2.1', 'credentials-test-rejected');
  });

  test('[AC-F12-2.1] an organisation that needs single sign-on is named', async ({ page }, testInfo) => {
    await setUp(page);
    github.faults.add({ kind: 'sso-required', org: 'contoso', pathPrefix: '/orgs/contoso/repos' });
    expect((await page.request.post('/api/v1/sources/rediscover', { data: { id: sourceId } })).ok()).toBe(true);
    const checks = await runTest(page);
    await expect(checks).toContainText('The organisation contoso requires single sign-on for this token.');
    await expect(checks).toContainText('Authorise the token for contoso in your account settings, then Test again.');
    await shot(page, testInfo, 'AC-F12-2.1', 'credentials-test-sso');
  });

  test('[AC-F12-2.1] a place the token cannot read is named', async ({ page }) => {
    await setUp(page);
    github.faults.add({ kind: 'server-error', status: 403 as never, pathPrefix: '/orgs/contoso/repos' });
    expect((await page.request.post('/api/v1/sources/rediscover', { data: { id: sourceId } })).ok()).toBe(true);
    const checks = await runTest(page);
    await expect(checks).toContainText('This credential cannot read contoso.');
    await expect(checks).toContainText('Ask for access to it, or exclude it from this source, then Test again.');
  });

  test('[AC-F12-2.1] a platform that is offline is said to be unreachable, not a bad token', async ({ page }) => {
    await setUp(page);
    github.faults.add({ kind: 'offline', mode: 'refused' });
    const checks = await runTest(page);
    await expect(checks).toContainText('The platform could not be reached.');
    await expect(checks).toContainText('Check the network and the address, then Test again.');
    await expect(checks).not.toContainText('rejected');
  });
});
