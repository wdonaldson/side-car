import AxeBuilder from '@axe-core/playwright';
import { createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { expect, test, type Page } from '@playwright/test';
import { AXE_TAGS, noSidewaysScroll, openSources, shot, touchTargets } from './helpers.js';

// Settings → Sources (F01 US1, T015) against the mock platforms: the real service, the real connectors, a mock GitHub and a
// mock Azure DevOps started by each test on a port of its own, so the three viewport projects never share a source.
test.use({ reducedMotion: 'reduce' });

let github: MockGithub;
let ado: MockAdo;
let githubUrl = '';
let adoUrl = '';

test.beforeEach(async () => {
  const scenario = JSON.parse(JSON.stringify(loadScenario('default'))) as unknown;
  github = await createMockGithub({ scenario });
  ado = await createMockAdo({ scenario, flavor: 'services' });
  githubUrl = await github.listen(0);
  adoUrl = `${await ado.listen(0)}/contoso`;
});
test.afterEach(async () => {
  await github.close();
  await ado.close();
});

const panel = (page: Page) => page.locator('.sync-panel');

async function connect(page: Page, platform: 'GitHub' | 'Azure DevOps', address: string) {
  await panel(page).getByRole('button', { name: 'Add a source' }).click();
  await panel(page).getByRole('combobox', { name: 'Platform' }).selectOption({ label: platform });
  if (platform === 'GitHub') {
    await panel(page).getByRole('combobox', { name: 'Edition' }).selectOption('ghes');
    await panel(page).getByLabel('Host address').fill(address);
  } else {
    await panel(page).getByLabel('Organisation address').fill(address);
  }
  await panel(page).getByRole('button', { name: 'Connect' }).click();
}

test.describe('Settings → Sources', () => {
  test('[AC-F01-1.1] adds a GitHub source and an Azure DevOps source and lists their organisations, projects and repositories', async ({ page }, testInfo) => {
    await openSources(page);
    await expect(panel(page).getByText('No source is connected yet')).toBeVisible();
    await shot(page, testInfo, 'sources-empty');

    const began = Date.now();
    await connect(page, 'GitHub', githubUrl);
    const gh = panel(page).getByRole('listitem').filter({ hasText: 'GitHub Enterprise Server' });
    await expect(gh).toBeVisible();
    await connect(page, 'Azure DevOps', adoUrl);
    const azure = panel(page).getByRole('listitem').filter({ hasText: 'Azure DevOps Services' });
    await expect(azure).toBeVisible();
    expect(Date.now() - began).toBeLessThan(30_000);

    await expect(gh.getByText('GitHub', { exact: true })).toBeVisible();
    await expect(gh.getByText('contoso', { exact: true })).toBeVisible();
    await expect(gh.getByText('web-app', { exact: true })).toBeVisible();
    await expect(gh.getByText(/Signed in as priya-raman/)).toBeVisible();
    await expect(azure.getByText('Azure DevOps', { exact: true })).toBeVisible();
    await expect(azure.getByText('Billing Platform', { exact: true })).toBeVisible();
    await expect(azure.getByText('billing-api', { exact: true }).first()).toBeVisible();
    await expect(panel(page).getByRole('status').filter({ hasText: 'Connected' })).toContainText('Connected');
    await expect(panel(page).getByRole('button', { name: 'Add a source' })).toBeFocused();
    await noSidewaysScroll(page);
    await touchTargets(page);
    await shot(page, testInfo, 'sources-connected');
  });

  test('says why a source was refused, keeps the form, and adds nothing', async ({ page }, testInfo) => {
    await openSources(page);
    await panel(page).getByRole('button', { name: 'Add a source' }).click();
    await panel(page).getByRole('combobox', { name: 'Edition' }).selectOption('ghes');
    await panel(page).getByLabel('Host address').fill('http://ghe.contoso.test');
    await panel(page).getByRole('button', { name: 'Connect' }).click();
    await expect(panel(page).getByRole('alert')).toContainText('Use an https:// URL');
    await expect(panel(page).getByRole('form', { name: 'Add a source' })).toBeVisible();
    await expect(panel(page).getByRole('list', { name: 'Connected sources' })).toHaveCount(0);
    await noSidewaysScroll(page);
    await touchTargets(page);
    await shot(page, testInfo, 'sources-refused');
    await panel(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(panel(page).getByRole('form', { name: 'Add a source' })).toHaveCount(0);
  });

  test('rediscovers, then removes only after asking, and the tree can be read at this width', async ({ page }, testInfo) => {
    await openSources(page);
    await connect(page, 'GitHub', githubUrl);
    const name = new URL(githubUrl).host;
    await expect(panel(page).getByRole('heading', { level: 3, name })).toBeVisible();

    await panel(page).getByRole('button', { name: `Rediscover ${name}` }).click();
    await expect(panel(page).getByRole('status').filter({ hasText: `Rediscovered ${name}` })).toBeAttached();
    await noSidewaysScroll(page);

    await panel(page).getByRole('button', { name: `Remove ${name}`, exact: true }).click();
    await expect(panel(page).getByRole('group', { name: `Remove ${name}` })).toContainText('Nothing changes on GitHub');
    await shot(page, testInfo, 'sources-confirm-remove');
    await panel(page).getByRole('button', { name: 'Keep it' }).click();
    await expect(panel(page).getByRole('heading', { level: 3, name })).toBeVisible();

    await panel(page).getByRole('button', { name: `Remove ${name}`, exact: true }).click();
    await panel(page).getByRole('button', { name: `Remove ${name} and its cached data` }).click();
    await expect(panel(page).getByText('No source is connected yet')).toBeVisible();
    await page.reload();
    await expect(panel(page).getByText('No source is connected yet')).toBeVisible(); // gone from the service, not just the screen
  });

  test('shows what the credential may not read, in words, and a source that cannot be reached', async ({ page }, testInfo) => {
    const view = (over: object) => ({
      id: 'gh:ghe.contoso.test', platform: 'github', edition: 'ghes', baseUrl: 'https://ghe.contoso.test', displayName: 'ghe.contoso.test', addedAt: 1, lastDiscoveredAt: 1, access: 'ok',
      identity: { login: 'priya-raman', kind: 'person', groupsReadable: false },
      nodes: [
        { key: 'gh:ghe.contoso.test/contoso', level: 'org', name: 'contoso', access: 'ok', archived: false },
        { key: 'gh:ghe.contoso.test/contoso/web-app', level: 'repo', parent: 'gh:ghe.contoso.test/contoso', name: 'web-app', access: 'ok', archived: false },
        { key: 'gh:ghe.contoso.test/acme', level: 'org', name: 'acme', access: 'sso-required', archived: false },
        { key: 'gh:ghe.contoso.test/finance', level: 'org', name: 'finance', access: 'no-access', archived: false },
      ],
      ...over,
    });
    await page.route('**/api/v1/sources', (route) => (route.request().method() === 'GET' ? route.fulfill({ json: { sources: [view({}), view({ id: 'gh:down.contoso.test', displayName: 'down.contoso.test', access: 'unreachable' })] } }) : route.continue()));
    await openSources(page);
    await expect(panel(page).getByText('SSO required')).toBeVisible();
    await expect(panel(page).getByText('No access').first()).toBeVisible();
    await expect(panel(page).getByText('Unreachable')).toBeVisible();
    await expect(panel(page).getByText(/cannot read teams or groups/).first()).toBeVisible();
    await noSidewaysScroll(page);
    await touchTargets(page);
    await shot(page, testInfo, 'sources-access-states');
  });

  test('says it could not load, then tries again', async ({ page }, testInfo) => {
    let calls = 0;
    await page.route('**/api/v1/sources', (route) => (route.request().method() === 'GET' && ++calls === 1 ? route.fulfill({ status: 500, json: { error: 'internal', detail: 'The service had a problem.' } }) : route.continue()));
    await page.goto(`/?token=${process.env.PRDASH_TOKEN ?? 'e2e-launch-token'}#tab=settings`);
    await expect(panel(page).getByRole('alert')).toContainText('Could not load your sources');
    await shot(page, testInfo, 'sources-load-failed');
    await panel(page).getByRole('button', { name: 'Try again' }).click();
    await expect(panel(page).getByText('No source is connected yet')).toBeVisible();
  });

  test('has no accessibility violations with sources listed and with the add form open', async ({ page }) => {
    await openSources(page);
    await connect(page, 'GitHub', githubUrl);
    await expect(panel(page).getByRole('list', { name: 'Connected sources' })).toBeVisible();
    expect((await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()).violations).toEqual([]);
    await panel(page).getByRole('button', { name: 'Add a source' }).click();
    expect((await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()).violations).toEqual([]);
  });
});
