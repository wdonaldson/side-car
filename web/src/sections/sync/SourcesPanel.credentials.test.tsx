// @vitest-environment jsdom
import './test-setup.js';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { CredentialsPanel, createChanges, fakeCredentialsApi, FIXTURE_NOW } from '../credentials/index.js';
import { SourcesPanel } from './SourcesPanel.js';
import { fakeSourcesApi } from './sources-fixtures.js';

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
