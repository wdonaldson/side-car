import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { openCredentials, panel, pastedToken } from './helpers.js';

// F12 T015, the page half (AC-F12-1.3): what a person sees and what the browser is sent never holds a secret. A token file holding a
// recognisable canary is named in the form; after adding, listing, reloading and removing, the page and every reply are scanned for
// the canary (raw and base64) and for the token that was typed into the form and refused. The server half scans the database,
// the logs and the files the app wrote (server/test/credentials-no-secret.test.ts).
test.use({ reducedMotion: 'reduce' });

test('[AC-F12-1.3] neither the page nor any reply holds the canary or a token typed into the form', async ({ page }, testInfo) => {
  const canary = `canary-${'Qw7x'.repeat(8)}`;
  const dir = mkdtempSync(join(tmpdir(), 'prdash-e2e-canary-'));
  const file = join(dir, 'token');
  writeFileSync(file, `${canary}\n`, { mode: 0o600 });
  const host = `ghe-nosecret-${testInfo.project.name}-${testInfo.parallelIndex}-${Date.now().toString(36)}.contoso.test`;
  const pasted = pastedToken();
  const seen: string[] = [];
  page.on('response', (r) => void r.text().then((t) => seen.push(t), () => undefined));

  try {
    await openCredentials(page);
    await panel(page).getByRole('button', { name: 'Add a credential' }).click();
    const form = panel(page).getByRole('form', { name: 'Add a credential' });
    await form.getByRole('combobox', { name: 'Source' }).selectOption('__new');
    await form.getByRole('combobox', { name: 'Edition' }).selectOption('ghes');
    await form.getByLabel('Host address').fill(host);
    await form.getByLabel('Path to the token file').fill(pasted);
    await form.getByRole('button', { name: /^Add this/ }).click();
    await expect(form.getByRole('alert')).toContainText('looks like a secret');
    await form.getByLabel('Path to the token file').fill(file);
    await form.getByRole('button', { name: /^Add this/ }).click();
    await expect(panel(page).getByRole('listitem', { name: `${host} token file` })).toBeVisible();
    await page.reload();
    await expect(panel(page).getByRole('listitem', { name: `${host} token file` })).toBeVisible();

    const status = await page.request.get('/api/v1/credentials').then((r) => r.text());
    const everything = [await page.content(), await page.locator('body').innerText(), status, ...seen].join('\n');
    for (const secret of [canary, pasted, Buffer.from(canary).toString('base64'), Buffer.from(pasted).toString('base64')]) expect(everything).not.toContain(secret);
    expect(everything).not.toMatch(/gh[pousr]_[A-Za-z0-9]{30,}/);
  } finally {
    const listed = await page.request.get('/api/v1/credentials').then((r) => (r.ok() ? (r.json() as Promise<{ credentials: { id: string; scopeRef: string }[] }>) : { credentials: [] }), () => ({ credentials: [] as { id: string; scopeRef: string }[] }));
    for (const c of listed.credentials) if (c.scopeRef === `gh:${host}`) await page.request.post('/api/v1/credentials/remove', { data: { id: c.id } });
    rmSync(dir, { recursive: true, force: true });
  }
});
