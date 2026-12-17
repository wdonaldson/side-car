import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { AXE_TAGS, noSidewaysScroll, openCredentials, panel, pastedToken, shot, touchTargets } from './helpers.js';

// Settings → Credentials (F12 T017) against the real service on fixtures: no input accepts a secret, a typed token is refused in
// fixed words and is gone from the page, and a credential is added and removed. The service (and so its list) is shared by every
// test and project of the run, so each test uses a host of its own and removes what it added.
test.use({ reducedMotion: 'reduce' });

let host = '';
test.beforeEach(() => {
  const info = test.info();
  host = `ghe-${info.project.name.replace('credentials-', '')}-${info.parallelIndex}-${Date.now().toString(36)}.contoso.test`;
});
test.afterEach(async ({ page }) => {
  const listed = await page.request.get('/api/v1/credentials').then((r) => (r.ok() ? (r.json() as Promise<{ credentials: { id: string; scopeRef: string }[] }>) : { credentials: [] }), () => ({ credentials: [] as { id: string; scopeRef: string }[] }));
  for (const c of listed.credentials) if (c.scopeRef === `gh:${host}`) await page.request.post('/api/v1/credentials/remove', { data: { id: c.id } });
});

async function fillForm(page: Page, path: string) {
  await panel(page).getByRole('button', { name: 'Add a credential' }).click();
  const form = panel(page).getByRole('form', { name: 'Add a credential' });
  await form.getByRole('combobox', { name: 'Source' }).selectOption('__new');
  await form.getByRole('combobox', { name: 'Edition' }).selectOption('ghes');
  await form.getByLabel('Host address').fill(host);
  await form.getByLabel('Path to the token file').fill(path);
  return form;
}

test.describe('Settings → Credentials', () => {
  test('[AC-F12-1.2] no input of the add form accepts a secret, for any kind it offers', async ({ page }, testInfo) => {
    await openCredentials(page);
    await panel(page).getByRole('button', { name: 'Add a credential' }).click();
    const form = panel(page).getByRole('form', { name: 'Add a credential' });
    for (const purpose of ['api', 'git']) {
      await form.getByRole('combobox', { name: 'What it is for' }).selectOption(purpose);
      const kinds = await form.getByRole('combobox', { name: 'Where the token is kept' }).locator('option').evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value));
      expect(kinds.length).toBeGreaterThan(0);
      for (const kind of kinds) {
        await form.getByRole('combobox', { name: 'Where the token is kept' }).selectOption(kind);
        const types = await form.locator('input').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).type));
        // Text and a date only: no password field, no file picker, no hidden field, no textarea.
        expect(types.filter((t) => t !== 'text' && t !== 'date')).toEqual([]);
        expect(await form.locator('textarea').count()).toBe(0);
        const labels = await form.locator('label').allTextContents();
        expect(labels.filter((l) => /^(token|secret|password|key)\b/i.test(l.trim()))).toEqual([]);
      }
    }
    await expect(form.getByText(/Never paste a token into any of these fields/)).toBeVisible();
    await shot(page, testInfo, 'AC-F12-1.2', 'credentials-add-form');
  });

  test('[AC-F12-1.2] a token typed into the path field is refused in fixed words, is gone from the page and is never stored', async ({ page }, testInfo) => {
    const pasted = pastedToken();
    await openCredentials(page);
    const replies: string[] = [];
    page.on('response', (r) => void r.text().then((t) => replies.push(t), () => undefined));
    const form = await fillForm(page, pasted);
    await form.getByRole('button', { name: /^Add this/ }).click();
    await expect(form.getByRole('alert')).toHaveText('That looks like a secret. Name where it is kept instead.');
    await expect(form.getByLabel('Path to the token file')).toHaveValue('');
    expect(await page.content()).not.toContain(pasted);
    await shot(page, testInfo, 'AC-F12-1.2', 'credentials-token-refused');
    const stored = await page.request.get('/api/v1/credentials').then((r) => r.text());
    expect(stored).not.toContain(pasted);
    expect(replies.join('\n')).not.toContain(pasted);
    expect(JSON.parse(stored).credentials.filter((c: { scopeRef: string }) => c.scopeRef === `gh:${host}`)).toEqual([]);
  });

  test('[AC-F12-1.2] a token typed into the name field is refused too', async ({ page }) => {
    const pasted = pastedToken();
    await openCredentials(page);
    const form = await fillForm(page, '~/.config/prdash/github-token');
    await form.getByLabel('Name').fill(pasted);
    await form.getByRole('button', { name: /^Add this/ }).click();
    await expect(form.getByRole('alert')).toHaveText('That looks like a secret. Name where it is kept instead.');
    expect(await page.content()).not.toContain(pasted);
  });

  test('adds a token file reference for a source that is not added yet, lists it, and removes it', async ({ page }, testInfo) => {
    await openCredentials(page);
    const form = await fillForm(page, '~/.config/prdash/github-token');
    await form.getByRole('button', { name: /^Add this/ }).click();
    const card = panel(page).getByRole('listitem', { name: `${host} token file` });
    await expect(card).toBeVisible();
    await expect(card.getByText('/.config/prdash/github-token', { exact: false }).first()).toBeVisible();
    await expect(card.getByText('Not tested yet')).toBeVisible();
    await expect(card.getByText(/add this source in Sources/)).toBeVisible();
    await noSidewaysScroll(page);
    await touchTargets(page);
    await shot(page, testInfo, '', 'credentials-added');

    await card.getByRole('button', { name: `Remove ${host} token file` }).click();
    await page.getByRole('dialog', { name: `Remove ${host} token file?` }).getByRole('button', { name: `Remove ${host} token file` }).click();
    await expect(card).toHaveCount(0);
  });

  test('has no accessibility violations, with the add form open', async ({ page }) => {
    await openCredentials(page);
    await panel(page).getByRole('button', { name: 'Add a credential' }).click();
    const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).include('.cred-panel').analyze();
    expect(results.violations).toEqual([]);
  });
});
