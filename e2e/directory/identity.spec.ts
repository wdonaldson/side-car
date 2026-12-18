import AxeBuilder from '@axe-core/playwright';
import { createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { expect, test, type Page } from '@playwright/test';
import { AXE_TAGS, noSidewaysScroll, openIdentity, shot, token, touchTargets } from './helpers.js';

// Settings → Identity (F01 US6, T030) against the mock platforms: the real service, the real connectors and the real directory,
// with a mock GitHub and a mock Azure DevOps started by each test on a port of its own. The service is shared by every test and
// project of the run, so each test uses an organisation name and an email address no other test has, finds its cards by those
// names, and removes the sources it added.
test.use({ reducedMotion: 'reduce' });

type Scenario = {
  tokens: { value: string; login: string; scopes: string[] }[];
  users: { login: string; email?: string }[];
  ado: { org: string; identities: { key: string; uniqueName: string }[] };
};

let github: MockGithub;
let ado: MockAdo;
let org = '';
let host = '';
let email = '';
const added: string[] = [];

/** Starts the mocks (with `tweak` applied to the scenario) and connects both as sources. Priya is the GitHub identity, Tomas the Azure DevOps one. */
async function connect(page: Page, tweak: (s: Scenario) => void = () => undefined): Promise<void> {
  const testInfo = test.info();
  const scenario = JSON.parse(JSON.stringify(loadScenario('default'))) as Scenario;
  org = `contoso-${testInfo.project.name.replace('directory-', '')}-${testInfo.parallelIndex}-${Date.now().toString(36)}`;
  email = `person.${org}@contoso.example`;
  scenario.ado.org = org;
  tweak(scenario);
  github = await createMockGithub({ scenario });
  ado = await createMockAdo({ scenario, flavor: 'services' });
  const githubUrl = await github.listen(0);
  const adoUrl = `${await ado.listen(0)}/${org}`;
  host = new URL(githubUrl).host;
  // The launch token becomes a cookie on the first page load; the requests below carry it.
  await page.goto(`/?token=${token}`);
  const gh = await page.request.post('/api/v1/sources', { data: { platform: 'github', edition: 'ghes', url: githubUrl } });
  expect(gh.ok()).toBe(true);
  added.push(((await gh.json()) as { id: string }).id);
  const az = await page.request.post('/api/v1/sources', { data: { platform: 'ado', edition: 'ado-services', url: adoUrl } });
  expect(az.ok()).toBe(true);
  added.push(((await az.json()) as { id: string }).id);
}

/** Both platforms vouch for one address: Priya's GitHub account (her token may read her address) and Tomas's Azure DevOps sign-in. */
const sameAddress = (s: Scenario): void => {
  s.tokens.find((t) => t.login === 'priya-raman')?.scopes.push('user:email');
  const priya = s.users.find((u) => u.login === 'priya-raman');
  if (priya !== undefined) priya.email = email;
  const tomas = s.ado.identities.find((i) => i.key === 'tomas-berg');
  if (tomas !== undefined) tomas.uniqueName = email;
};

test.afterEach(async ({ page }) => {
  for (const id of added.splice(0)) await page.request.post('/api/v1/sources/remove', { data: { id } });
  await github?.close();
  await ado?.close();
});

const panel = (page: Page) => page.locator('.directory-panel');
const ghCard = (page: Page) => panel(page).getByRole('listitem', { name: host, exact: true });
const adoCard = (page: Page) => panel(page).getByRole('listitem', { name: org, exact: true });
const unlinkGh = (page: Page) => panel(page).getByRole('button', { name: `Unlink priya-raman on ${host}` });

test.describe('Settings → Identity', () => {
  test('shows who I am on each source, with the email and whether it is verified @AC-F01-6.1', async ({ page }, testInfo) => {
    await connect(page, (s) => {
      s.tokens.find((t) => t.login === 'priya-raman')?.scopes.push('user:email');
      const priya = s.users.find((u) => u.login === 'priya-raman');
      if (priya !== undefined) priya.email = email;
    });
    await openIdentity(page);
    await expect(ghCard(page).getByText('priya-raman', { exact: true })).toBeVisible();
    await expect(ghCard(page).getByText(email)).toBeVisible();
    await expect(ghCard(page).getByText('Verified')).toBeVisible();
    await expect(adoCard(page).getByText('tomas.berg@contoso.example', { exact: true })).toBeVisible();
    await noSidewaysScroll(page);
    await touchTargets(page);
    await shot(page, testInfo, 'AC-F01-6.1', 'identity-accounts');
  });

  test('two accounts with one verified email are one person; unlinking is remembered; I can link them again @AC-F01-6.2', async ({ page }, testInfo) => {
    await connect(page, sameAddress);
    await openIdentity(page);
    // Linked by the verified address, though the two display names differ.
    await expect(unlinkGh(page)).toBeVisible();
    await expect(panel(page).getByRole('button', { name: `Unlink ${email} on ${org}` })).toBeVisible();
    await expect(ghCard(page).getByText(/Same person as/)).toBeVisible();
    await noSidewaysScroll(page);
    await touchTargets(page);
    await shot(page, testInfo, 'AC-F01-6.2', 'identity-linked');

    await unlinkGh(page).click();
    await expect(unlinkGh(page)).toHaveCount(0);
    await expect(ghCard(page).getByText(/Same person as/)).toHaveCount(0);
    await expect(panel(page).getByRole('status').filter({ hasText: 'Unlinked' })).toBeAttached();
    // Read again: the service does not link them again by itself.
    await page.reload();
    await expect(panel(page).getByRole('heading', { level: 2, name: 'Identity' })).toBeVisible();
    await expect(ghCard(page)).toBeVisible();
    await expect(unlinkGh(page)).toHaveCount(0);
    await shot(page, testInfo, 'AC-F01-6.2', 'identity-unlinked');

    // The user's own say-so links them again.
    const form = panel(page).getByRole('form', { name: 'Link two accounts' });
    await form.getByRole('combobox', { name: 'First account' }).selectOption({ label: `priya-raman on ${host}` });
    await form.getByRole('combobox', { name: 'Second account' }).selectOption({ label: `${email} on ${org}` });
    await form.getByRole('button', { name: 'Link these accounts' }).click();
    await expect(unlinkGh(page)).toBeVisible();
  });

  test('two accounts that share only a display name stay apart until I link them @AC-F01-6.2', async ({ page }, testInfo) => {
    await connect(page, (s) => {
      // Tomas's Azure DevOps profile carries Priya's name, which means nothing: the addresses differ.
      const tomas = s.ado.identities.find((i) => i.key === 'tomas-berg') as { displayName?: string } | undefined;
      if (tomas !== undefined) tomas.displayName = 'Priya Raman';
    });
    await openIdentity(page);
    await expect(ghCard(page)).toBeVisible();
    await expect(adoCard(page)).toBeVisible();
    await expect(unlinkGh(page)).toHaveCount(0);
    await expect(panel(page).getByText(new RegExp(`${host}.*share the address`))).toHaveCount(0);
    await shot(page, testInfo, 'AC-F01-6.2', 'identity-apart');

    const form = panel(page).getByRole('form', { name: 'Link two accounts' });
    await form.getByRole('combobox', { name: 'First account' }).selectOption({ label: `priya-raman on ${host}` });
    await form.getByRole('combobox', { name: 'Second account' }).selectOption({ label: `tomas.berg@contoso.example on ${org}` });
    await form.getByRole('button', { name: 'Link these accounts' }).click();
    await expect(unlinkGh(page)).toBeVisible();
    await expect(ghCard(page).getByText(/Same person as/)).toBeVisible();
  });

  test('a credential that cannot read groups says which features degrade and how @AC-F01-6.3', async ({ page }, testInfo) => {
    // Priya's token has no read:org scope; the Azure DevOps token can read the Graph.
    await connect(page, (s) => {
      const t = s.tokens.find((x) => x.login === 'priya-raman');
      if (t !== undefined) t.scopes = ['repo'];
    });
    await openIdentity(page);
    const note = ghCard(page).getByRole('group', { name: `What degrades on ${host}` });
    await expect(note).toBeVisible();
    await expect(note.getByText('Cannot read teams or groups')).toBeVisible();
    await expect(note.getByText(/not recognised as yours/)).toBeVisible();
    await expect(note.getByText(/do not match you/)).toBeVisible();
    await expect(note.getByText(/is blank/)).toBeVisible();
    await expect(note.getByText(/read:org/)).toBeVisible();
    await expect(adoCard(page).getByRole('group')).toHaveCount(0);
    await noSidewaysScroll(page);
    await touchTargets(page);
    await shot(page, testInfo, 'AC-F01-6.3', 'identity-degraded');
  });

  test('has no accessibility violations @AC-F01-6.2', async ({ page }) => {
    await connect(page, sameAddress);
    await openIdentity(page);
    await expect(unlinkGh(page)).toBeVisible();
    expect((await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()).violations).toEqual([]);
  });

  test('says it could not load, and loads when asked again @AC-F01-6.1', async ({ page }, testInfo) => {
    // The service is shared with the other specs, which add and link accounts, so it says "the directory changed" now and then. This test is about a
    // failed load, not live updates: its live channel is silent, and only the first read fails, so nothing but its own click can make the second.
    await page.routeWebSocket('**/api/v1/live', () => undefined);
    let reads = 0;
    await page.route('**/api/v1/directory', (route) => ((reads += 1) === 1 ? route.fulfill({ status: 500, json: { error: 'internal' } }) : route.continue()));
    await openIdentity(page);
    await expect(panel(page).getByRole('alert')).toContainText('Could not load your accounts');
    await shot(page, testInfo, 'AC-F01-6.1', 'identity-load-failed');
    expect(reads).toBe(1);
    await panel(page).getByRole('button', { name: 'Try again' }).click();
    await expect(panel(page).getByRole('alert')).toHaveCount(0);
  });

  test('reads the directory again when the service says it changed, with no reload @AC-F01-6.1', async ({ page }, testInfo) => {
    // The service's live channel is played by the test: the panel opens with nothing recorded, then is told to read again.
    const key = (id: string) => ({ sourceId: 'gh:live.test', platformUserId: id });
    const empty = { sources: [{ id: 'gh:live.test', name: 'live.test', degraded: [] }], accounts: [], people: [], suggestions: [] };
    const recorded = {
      ...empty,
      accounts: [{ ...key('U1'), sourceName: 'live.test', login: 'riley-quinn', kind: 'person', isMe: true, personId: null }],
    };
    let current: unknown = empty;
    // The reads of the directory the page makes (a request with `probe` in it is the test's own and is not counted).
    let reads = 0;
    await page.route('**/api/v1/directory*', (route) => {
      if (!route.request().url().includes('probe')) reads += 1;
      return route.fulfill({ json: current });
    });
    // Every panel on the page that listens opens its own socket, so a message goes to all of them, whichever opened last.
    const sockets: Array<{ send: (message: string) => void }> = [];
    const push = (message: string): void => sockets.forEach((ws) => ws.send(message));
    await page.routeWebSocket('**/api/v1/live', (ws) => {
      sockets.push(ws);
      ws.send(JSON.stringify({ type: 'hello', seq: 0 }));
    });
    // After the socket route, so it wraps the route's socket: the page counts the sockets it opens and the messages they receive, so the test knows when a message has arrived rather than guessing a delay.
    await page.addInitScript(() => {
      const w = window as unknown as { __live: { opened: number; messages: number } };
      w.__live = { opened: 0, messages: 0 };
      const Native = window.WebSocket;
      window.WebSocket = class extends Native {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(url, protocols as string);
          w.__live.opened += 1;
          this.addEventListener('message', () => (w.__live.messages += 1));
        }
      };
    });
    const live = () => page.evaluate(() => (window as unknown as { __live: { opened: number; messages: number } }).__live);
    /** Sends `message` to every socket and waits until the page has received it on each. */
    const send = async (message: string): Promise<void> => {
      const before = (await live()).messages;
      const to = sockets.length;
      push(message);
      await expect.poll(async () => (await live()).messages - before).toBe(to);
    };
    await openIdentity(page);
    const card = panel(page).getByRole('listitem', { name: 'live.test', exact: true });
    await expect(card.getByText(/No account is recorded for this source yet/)).toBeVisible();
    // Every socket the page opened is connected, and has said hello, before the test speaks.
    await expect.poll(async () => (await live()).opened).toBeGreaterThan(0);
    await expect.poll(async () => [sockets.length, (await live()).messages]).toEqual([(await live()).opened, (await live()).opened]);
    await shot(page, testInfo, 'AC-F01-6.1', 'identity-before-live');

    // Not the directory key: nothing is read. The page has the message; a request of its own, sent after it, comes back before the check.
    const readsBefore = reads;
    await send(JSON.stringify({ type: 'invalidate', keys: ['sync.status'], seq: 1 }));
    await page.evaluate(() => fetch('/api/v1/directory?probe=1').then((r) => r.status));
    expect(reads).toBe(readsBefore);
    await expect(card.getByText(/No account is recorded for this source yet/)).toBeVisible();

    current = recorded;
    await send(JSON.stringify({ type: 'invalidate', keys: ['directory'], seq: 2 }));
    await expect(card.getByText('riley-quinn', { exact: true })).toBeVisible();
    expect(reads).toBe(readsBefore + 1);
    await expect(panel(page).getByText('Loading your accounts')).toHaveCount(0);
    await noSidewaysScroll(page);
    await shot(page, testInfo, 'AC-F01-6.1', 'identity-after-live');
  });
});
