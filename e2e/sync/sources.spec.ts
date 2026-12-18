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

// The service (and so its list) is shared by every test and project of the run, so each test connects mocks of its own, with an
// organisation name no other test has, finds its cards by that name, and removes what it added.
let org = '';

test.beforeEach(async () => {
  const testInfo = test.info();
  const scenario = JSON.parse(JSON.stringify(loadScenario('default'))) as { ado: { org: string } };
  org = `contoso-${testInfo.project.name.replace('sync-', '')}-${testInfo.parallelIndex}-${Date.now().toString(36)}`;
  scenario.ado.org = org;
  github = await createMockGithub({ scenario });
  ado = await createMockAdo({ scenario, flavor: 'services' });
  githubUrl = await github.listen(0);
  adoUrl = `${await ado.listen(0)}/${org}`;
});
test.afterEach(async ({ page }) => {
  const listed = await page.request.get('/api/v1/sources').then((r) => (r.ok() ? (r.json() as Promise<{ sources: { id: string; baseUrl: string }[] }>) : { sources: [] }), () => ({ sources: [] as { id: string; baseUrl: string }[] }));
  for (const s of listed.sources) if (s.baseUrl.includes(githubUrl.replace('http://', '')) || s.baseUrl.endsWith(`/${org}`)) await page.request.post('/api/v1/sources/remove', { data: { id: s.id } });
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
  let armed = false;
  test.beforeEach(() => void (armed = false));
  test('[AC-F01-1.1] adds a GitHub source and an Azure DevOps source and lists their organisations, projects and repositories', async ({ page }, testInfo) => {
    await page.route('**/api/v1/sources', (route) => (route.request().method() === 'GET' && !armed ? route.fulfill({ json: { sources: [] } }) : route.continue()));
    await openSources(page);
    await expect(panel(page).getByText('No source is connected yet')).toBeVisible();
    await shot(page, testInfo, 'sources-empty');
    armed = true;

    const began = Date.now();
    await connect(page, 'GitHub', githubUrl);
    const gh = panel(page).getByRole('listitem', { name: new URL(githubUrl).host });
    await expect(gh).toBeVisible();
    await connect(page, 'Azure DevOps', adoUrl);
    const azure = panel(page).getByRole('listitem', { name: org });
    await expect(azure).toBeVisible();
    expect(Date.now() - began).toBeLessThan(30_000);

    await expect(gh.getByText('GitHub', { exact: true })).toBeVisible();
    await expect(gh.getByText('contoso', { exact: true })).toBeVisible();
    await expect(gh.getByText('web-app', { exact: true })).toBeVisible();
    await expect(gh.getByText(/Signed in as priya-raman/)).toBeVisible();
    await expect(azure.getByText('Azure DevOps', { exact: true })).toBeVisible();
    await expect(azure.getByText('Billing Platform', { exact: true })).toBeVisible();
    await expect(azure.getByText('billing-api', { exact: true }).first()).toBeVisible();
    await expect(panel(page).getByRole('status').filter({ hasText: 'Connected' })).toBeAttached();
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
    await expect(panel(page).getByRole('listitem', { name: 'ghe.contoso.test' })).toHaveCount(0);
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
    await expect(panel(page).getByRole('heading', { level: 3, name })).toHaveCount(0);
    await page.reload();
    await expect(panel(page).getByRole('heading', { level: 2, name: 'Sources' })).toBeVisible();
    await expect(panel(page).getByRole('heading', { level: 3, name })).toHaveCount(0); // gone from the service, not just the screen
  });

  test('[AC-F01-4.1] excludes a repo from the panel, keeps it excluded across a reload, and the next sync asks the platform nothing about it', async ({ page }, testInfo) => {
    await openSources(page);
    await connect(page, 'GitHub', githubUrl);
    const name = new URL(githubUrl).host;
    const gh = panel(page).getByRole('listitem', { name });
    await expect(gh.getByRole('button', { name: 'Exclude web-app' })).toBeVisible();
    const row = gh.locator('.sync-node', { has: page.getByText('web-app', { exact: true }) });

    await gh.getByRole('button', { name: 'Exclude web-app' }).click();
    await expect(gh.getByRole('button', { name: 'Include web-app' })).toHaveAttribute('aria-pressed', 'true');
    await expect(row.getByText('Excluded', { exact: true })).toBeVisible();
    await expect(panel(page).getByRole('status').filter({ hasText: 'Excluded web-app' })).toBeAttached();
    await expect(gh.getByRole('button', { name: 'Exclude billing-api' })).toBeVisible();
    await noSidewaysScroll(page);
    await touchTargets(page);
    await shot(page, testInfo, 'sources-repo-excluded');

    // Held by the service, not the screen.
    await page.reload();
    await expect(panel(page).getByRole('heading', { level: 2, name: 'Sources' })).toBeVisible();
    await expect(gh.getByRole('button', { name: 'Include web-app' })).toBeVisible();

    // Nothing is asked about it: the mock's own log of requests is the proof.
    const listed = (await page.request.get('/api/v1/sources').then((r) => r.json())) as { sources: { id: string; baseUrl: string }[] };
    const sourceId = listed.sources.find((x) => x.baseUrl.includes(githubUrl.replace('http://', '')))?.id as string;
    const before = ((await page.request.get('/api/v1/sync/status').then((r) => r.json())) as { sources: { sourceId: string; lastGoodSyncAt: number | null }[] }).sources.find((x) => x.sourceId === sourceId)?.lastGoodSyncAt ?? 0;
    github.requestLog.clear();
    expect((await page.request.post('/api/v1/sync/now', { data: { sourceId } })).ok()).toBe(true);
    await expect
      .poll(async () => ((await page.request.get('/api/v1/sync/status').then((r) => r.json())) as { sources: { sourceId: string; lastGoodSyncAt: number | null }[] }).sources.find((x) => x.sourceId === sourceId)?.lastGoodSyncAt ?? 0, { message: 'a sync finished', timeout: 30_000 })
      .toBeGreaterThan(before);
    expect(github.requestLog.count()).toBeGreaterThan(0);
    expect(github.requestLog.count({ mentions: 'web-app' })).toBe(0);

    // And it can come back.
    await gh.getByRole('button', { name: 'Include web-app' }).click();
    await expect(gh.getByRole('button', { name: 'Exclude web-app' })).toHaveAttribute('aria-pressed', 'false');
    await expect(row.getByText('Excluded', { exact: true })).toHaveCount(0);
  });

  test('the Identity panel lists the account of a source as soon as it is added, with no reload', async ({ page }) => {
    await openSources(page);
    const identity = page.getByRole('region', { name: 'Identity' });
    // What it says depends on the data state (no source, or still reading), which other tests on this service change: that it says something is what this test is about.
    await expect(identity.locator('[data-no-data]')).toBeVisible();
    await connect(page, 'GitHub', githubUrl);
    await expect(identity.locator('[data-no-data]')).toHaveCount(0);
    await expect(identity.getByText(new URL(githubUrl).host).first()).toBeVisible();
  });

  test('[AC-F01-4.1] an excluded organisation says so on every repo under it, in words, and one repo can be included again', async ({ page }, testInfo) => {
    await openSources(page);
    await connect(page, 'GitHub', githubUrl);
    const name = new URL(githubUrl).host;
    const gh = panel(page).getByRole('listitem', { name });
    await expect(gh.getByRole('button', { name: 'Exclude contoso' })).toBeVisible();

    await gh.getByRole('button', { name: 'Exclude contoso' }).click();
    await expect(gh.getByRole('button', { name: 'Include contoso' })).toBeVisible();
    await expect(gh.getByText('Excluded by contoso').first()).toBeVisible();
    await expect(gh.getByRole('button', { name: 'Include web-app' })).toHaveAttribute('aria-pressed', 'true');
    // The organisation's button is on its own row's line, like the repos' (not wrapped under it), and clear of the count.
    const orgButton = await gh.getByRole('button', { name: 'Include contoso' }).boundingBox();
    const orgRow = await gh.locator('summary', { hasText: 'contoso' }).first().boundingBox();
    expect(orgButton !== null && orgRow !== null && orgButton.y >= orgRow.y - 1 && orgButton.y + orgButton.height <= orgRow.y + orgRow.height + 1).toBe(true);
    await noSidewaysScroll(page);
    await touchTargets(page);
    await shot(page, testInfo, 'sources-org-excluded');

    await gh.getByRole('button', { name: 'Include web-app' }).click();
    await expect(gh.getByText('Included here')).toBeVisible();
    await expect(gh.getByRole('button', { name: 'Exclude web-app' })).toBeVisible();
    await expect(gh.getByRole('button', { name: 'Include billing-api' })).toBeVisible();
    await shot(page, testInfo, 'sources-repo-included-again');

    await gh.getByRole('button', { name: 'Include contoso' }).click();
    await expect(gh.getByRole('button', { name: 'Exclude contoso' })).toBeVisible();
    await expect(gh.getByText(/^Excluded/)).toHaveCount(0);
  });

  test('shows what the credential may not read, in words, and a source that cannot be reached', async ({ page }, testInfo) => {
    const view = (over: object) => ({
      id: 'gh:ghe.contoso.test', platform: 'github', edition: 'ghes', baseUrl: 'https://ghe.contoso.test', displayName: 'ghe.contoso.test', addedAt: Date.now() - 60_000, lastDiscoveredAt: Date.now() - 60_000, access: 'ok',
      identity: { login: 'priya-raman', kind: 'person', groupsReadable: false },
      nodes: [
        { key: 'gh:ghe.contoso.test/contoso', level: 'org', name: 'contoso', access: 'ok', archived: false, exclusion: { excluded: false, own: false } },
        { key: 'gh:ghe.contoso.test/contoso/web-app', level: 'repo', parent: 'gh:ghe.contoso.test/contoso', name: 'web-app', access: 'ok', archived: false, exclusion: { excluded: false, own: false } },
        { key: 'gh:ghe.contoso.test/acme', level: 'org', name: 'acme', access: 'sso-required', archived: false, exclusion: { excluded: false, own: false } },
        { key: 'gh:ghe.contoso.test/finance', level: 'org', name: 'finance', access: 'no-access', archived: false, exclusion: { excluded: false, own: false } },
      ],
      ...over,
    });
    await page.route('**/api/v1/sources', (route) => (route.request().method() === 'GET' ? route.fulfill({ json: { sources: [view({}), view({ id: 'gh:down.contoso.test', displayName: 'down.contoso.test', access: 'unreachable' })] } }) : route.continue()));
    await openSources(page);
    await expect(panel(page).getByText('SSO required').first()).toBeVisible();
    await expect(panel(page).getByText('No access').first()).toBeVisible();
    await expect(panel(page).getByText('Unreachable').first()).toBeVisible();
    await expect(panel(page).getByText(/cannot read teams or groups/).first()).toBeVisible();
    await noSidewaysScroll(page);
    await touchTargets(page);
    await shot(page, testInfo, 'sources-access-states');
  });

  test('says it could not load, then tries again', async ({ page }, testInfo) => {
    // The Credentials panel reads the sources too, so the list fails for every reader until the test lets it through.
    let failing = true;
    await page.route('**/api/v1/sources', (route) => (route.request().method() === 'GET' && failing ? route.fulfill({ status: 500, json: { error: 'internal', detail: 'The service had a problem.' } }) : route.continue()));
    await page.goto(`/?token=${process.env.PRDASH_TOKEN ?? 'e2e-launch-token'}#tab=settings`);
    await expect(panel(page).getByRole('alert')).toContainText('Could not load your sources');
    await shot(page, testInfo, 'sources-load-failed');
    failing = false;
    await panel(page).getByRole('button', { name: 'Try again' }).click();
    await expect(panel(page).getByRole('heading', { level: 2, name: 'Sources' })).toBeVisible();
    await expect(panel(page).getByRole('alert')).toHaveCount(0);
  });

  test('has no accessibility violations with sources listed and with the add form open', async ({ page }) => {
    await openSources(page);
    await connect(page, 'GitHub', githubUrl);
    await expect(panel(page).getByRole('listitem', { name: new URL(githubUrl).host })).toBeVisible();
    expect((await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()).violations).toEqual([]);
    await panel(page).getByRole('button', { name: 'Add a source' }).click();
    expect((await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()).violations).toEqual([]);
  });
});
