// @vitest-environment jsdom
import './test-setup.js';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CredentialView } from '@prdash/shared';
import { describe, expect, it } from 'vitest';
import { ADO_KEYCHAIN, CredentialsPanel, GITHUB_FILE, createChanges, fakeCredentialsApi, FIXTURE_NOW } from '../credentials/index.js';
import { SourcesPanel } from './SourcesPanel.js';
import { ADO_SOURCE, GITHUB_SOURCE, fakeSourcesApi } from './sources-fixtures.js';

// F12 T017: the Credentials and Sources panels rendered together, with one service behind them, as the first-run path goes:
// add a credential, then connect the source below it, and the reverse with the add form already open. Neither may need a reload.

function both() {
  const sources = fakeSourcesApi({ sources: [] });
  const credentials = fakeCredentialsApi({ credentials: [] });
  // One service: the credential routes read the sources the Sources routes keep, and the add form reads the credentials kept.
  const api = { ...sources, ...credentials, sources: sources.sources, credentials: credentials.credentials };
  const changes = createChanges();
  render(
    <>
      <CredentialsPanel api={api} now={() => FIXTURE_NOW} changes={changes} />
      <SourcesPanel api={api} now={() => FIXTURE_NOW} changes={changes} />
    </>,
  );
  return { sources, credentials };
}

const credentialsPanel = () => within(screen.getByRole('region', { name: 'Credentials' }));
const sourcesPanel = () => within(screen.getByRole('region', { name: 'Sources' }));

async function addCredentialFor(user: ReturnType<typeof userEvent.setup>, host: string) {
  await user.click(await credentialsPanel().findByRole('button', { name: 'Add a credential' }));
  const form = within(credentialsPanel().getByRole('form', { name: 'Add a credential' }));
  await user.selectOptions(form.getByRole('combobox', { name: 'Source' }), '__new');
  await user.selectOptions(form.getByRole('combobox', { name: 'Edition' }), 'ghes');
  await user.type(form.getByLabelText('Host address'), host);
  await user.type(form.getByLabelText('Path to the token file'), '~/.config/prdash/token');
  await user.click(form.getByRole('button', { name: /^Add this/ }));
}

async function openSourceForm(user: ReturnType<typeof userEvent.setup>, host: string) {
  await user.click(await sourcesPanel().findByRole('button', { name: 'Add a source' }));
  const form = within(sourcesPanel().getByRole('form', { name: 'Add a source' }));
  await user.selectOptions(form.getByRole('combobox', { name: 'Edition' }), 'ghes');
  await user.type(form.getByLabelText('Host address'), host);
  return form;
}

describe('the Credentials and Sources panels', () => {
  it('add a credential, then connect its source: the credential row gets its Test button without a reload', async () => {
    const user = userEvent.setup();
    both();
    await addCredentialFor(user, 'ghe.contoso.test');
    const row = within(await credentialsPanel().findByRole('listitem', { name: 'ghe.contoso.test token file' }));
    expect(row.getByText(/add this source in Sources/)).toBeInTheDocument();
    expect(row.queryByRole('button', { name: /^Test/ })).toBeNull();

    const form = await openSourceForm(user, 'ghe.contoso.test');
    expect(await form.findByRole('combobox', { name: 'Credential' })).toBeInTheDocument();
    await user.click(form.getByRole('button', { name: 'Connect' }));
    expect(await sourcesPanel().findByRole('listitem', { name: 'ghe.contoso.test' })).toBeInTheDocument();

    const after = within(credentialsPanel().getByRole('listitem', { name: 'ghe.contoso.test token file' }));
    expect(await after.findByRole('button', { name: 'Test ghe.contoso.test token file' })).toBeInTheDocument();
    expect(after.queryByText(/add this source in Sources/)).toBeNull();
  });

  it('with the add-a-source form already open, a credential added above appears in its picker', async () => {
    const user = userEvent.setup();
    both();
    const form = await openSourceForm(user, 'ghe.contoso.test');
    expect(form.getByText(/No credential is set up for this address yet/)).toBeInTheDocument();
    await addCredentialFor(user, 'ghe.contoso.test');
    expect(await form.findByRole('combobox', { name: 'Credential' })).toBeInTheDocument();
    expect(form.queryByText(/No credential is set up for this address yet/)).toBeNull();
  });

  it('removing the source takes the Test button away', async () => {
    const user = userEvent.setup();
    both();
    await addCredentialFor(user, 'ghe.contoso.test');
    const form = await openSourceForm(user, 'ghe.contoso.test');
    await user.click(form.getByRole('button', { name: 'Connect' }));
    expect(await credentialsPanel().findByRole('button', { name: 'Test ghe.contoso.test token file' })).toBeInTheDocument();

    await user.click(sourcesPanel().getByRole('button', { name: 'Remove ghe.contoso.test' }));
    await user.click(await sourcesPanel().findByRole('button', { name: 'Remove ghe.contoso.test and its cached data' }));
    expect(await credentialsPanel().findByText(/add this source in Sources/)).toBeInTheDocument();
  });
});

// F12 T035 (AC-F12-4.1, AC-F12-4.2): the warnings a credential carries show on the card of the source it is kept for.
describe('credential warnings on the source card', () => {
  const OPEN: CredentialView = { ...GITHUB_FILE, status: { ...GITHUB_FILE.status, permsWarning: 'world-readable' as const, permsMode: '0644' } };
  const cards = (credentials: CredentialView[]) => {
    const sources = fakeSourcesApi({ sources: [GITHUB_SOURCE, ADO_SOURCE] });
    const creds = fakeCredentialsApi({ credentials });
    const api = { ...sources, ...creds, sources: sources.sources, credentials: creds.credentials };
    const changes = createChanges();
    render(
      <>
        <CredentialsPanel api={api} now={() => FIXTURE_NOW} changes={changes} />
        <SourcesPanel api={api} now={() => FIXTURE_NOW} changes={changes} />
      </>,
    );
  };

  it('names a readable token file on its own source and not on another, never with a path', async () => {
    cards([OPEN]);
    const github = within(await sourcesPanel().findByRole('listitem', { name: 'github.com' }));
    const warning = await github.findByText(/The file behind Contoso token file can be read by anyone on this computer \(mode 0644\)/);
    expect(warning).toBeInTheDocument();
    expect(warning.textContent).not.toContain('/home/');
    expect(within(sourcesPanel().getByRole('listitem', { name: 'contoso' })).queryByRole('list', { name: /Credential warnings/ })).toBeNull();
  });

  it('says a token ends soon, or has ended, and a distant date says nothing', async () => {
    cards([
      { ...ADO_KEYCHAIN, scopeRef: 'ado:dev.azure.com/contoso', expiresAt: FIXTURE_NOW + 6 * 86_400_000 },
      { ...GITHUB_FILE, expiresAt: FIXTURE_NOW - 86_400_000 },
    ]);
    const ado = within(await sourcesPanel().findByRole('listitem', { name: 'contoso' }));
    expect(await ado.findByText(/Fabrikam keychain item: Expires in 6 days/)).toBeInTheDocument();
    const github = within(sourcesPanel().getByRole('listitem', { name: 'github.com' }));
    expect(await github.findByText(/Contoso token file: Expired on 2026-12-16/)).toBeInTheDocument();
  });

  it('shows no warning for a credential that is fine', async () => {
    cards([{ ...GITHUB_FILE, expiresAt: FIXTURE_NOW + 90 * 86_400_000 }]);
    const github = within(await sourcesPanel().findByRole('listitem', { name: 'github.com' }));
    expect(await github.findByText(/Signed in as/)).toBeInTheDocument();
    expect(github.queryByRole('list', { name: /Credential warnings/ })).toBeNull();
  });

  it('takes the person to the credential, which gets focus', async () => {
    const user = userEvent.setup();
    cards([OPEN]);
    const github = within(await sourcesPanel().findByRole('listitem', { name: 'github.com' }));
    const row = await credentialsPanel().findByRole('listitem', { name: 'Contoso token file' });
    row.scrollIntoView = () => undefined;
    await user.click(await github.findByRole('button', { name: 'Show it in Credentials' }));
    expect(row).toHaveFocus();
  });

  it('keeps the sources when the credentials cannot be read', async () => {
    const sources = fakeSourcesApi({ sources: [GITHUB_SOURCE] });
    render(<SourcesPanel api={{ ...sources, credentials: () => Promise.reject(new Error('down')) }} now={() => FIXTURE_NOW} />);
    const github = within(await sourcesPanel().findByRole('listitem', { name: 'github.com' }));
    expect(github.queryByRole('list', { name: /Credential warnings/ })).toBeNull();
  });
});
