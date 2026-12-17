// @vitest-environment jsdom
import './test-setup.js';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@prdash/shared';
import { describe, expect, it } from 'vitest';
import { SourcesPanel } from './SourcesPanel.js';
import { ADO_SOURCE, GITHUB_SOURCE, NOW, UNREACHABLE_SOURCE, fakeSourcesApi } from './sources-fixtures.js';

// F01 T015: the Sources panel. Fictional data; the service is faked at the four routes.

const show = (opts: Parameters<typeof fakeSourcesApi>[0] = {}) => {
  const api = fakeSourcesApi(opts);
  render(<SourcesPanel api={api} now={() => NOW} />);
  return api;
};
const card = (name: string) => screen.getByRole('listitem', { name });
const add = () => screen.getByRole('button', { name: 'Add a source' });

describe('the list of sources', () => {
  it('shows each source with its platform badge, edition, who the credential is and when it was discovered', async () => {
    show();
    const gh = within(await screen.findByRole('listitem', { name: 'github.com' }));
    expect(gh.getByText('GitHub')).toBeInTheDocument();
    expect(gh.getByText('GitHub.com')).toBeInTheDocument();
    expect(gh.getByText(/Signed in as priya-raman/)).toBeInTheDocument();
    expect(gh.getByText(/Discovered 5 minutes ago/)).toBeInTheDocument();
    const ado = within(card('contoso'));
    expect(ado.getByText('Azure DevOps')).toBeInTheDocument();
    expect(ado.getByText('Azure DevOps Services')).toBeInTheDocument();
    expect(ado.getByText(/Discovered just now/)).toBeInTheDocument();
  });

  it('shows what was discovered: organisations or projects with their repositories, and how many', async () => {
    show();
    const gh = within(await screen.findByRole('listitem', { name: 'github.com' }));
    expect(gh.getByText('Found 2 organisations and 3 repositories.')).toBeInTheDocument();
    for (const name of ['contoso', 'web-app', 'billing-api', 'old-tools', 'acme-sso']) expect(gh.getByText(name)).toBeInTheDocument();
    expect(gh.getByText('Archived')).toBeInTheDocument();
    expect(within(card('contoso')).getByText('Found 2 projects and 1 repository.')).toBeInTheDocument();
  });

  it('says in words what a node the credential cannot read needs, and a source that cannot be reached', async () => {
    show({ sources: [GITHUB_SOURCE, ADO_SOURCE, UNREACHABLE_SOURCE] });
    const gh = within(await screen.findByRole('listitem', { name: 'github.com' }));
    expect(gh.getByText('SSO required')).toBeInTheDocument();
    expect(within(card('contoso')).getByText('No access')).toBeInTheDocument();
    const down = within(card('ghe.contoso.test'));
    expect(down.getByText('Unreachable')).toBeInTheDocument();
    expect(down.getByText('The host could not be reached. What was found last time is kept.')).toBeInTheDocument();
  });

  it('says what degrades when the credential cannot read teams', async () => {
    show();
    await screen.findByRole('listitem', { name: 'github.com' });
    expect(within(card('contoso')).getByText(/cannot read teams or groups/)).toBeInTheDocument();
    expect(within(card('github.com')).queryByText(/cannot read teams or groups/)).toBeNull();
  });

  it('is an empty state that says what to do when nothing is connected', async () => {
    show({ sources: [] });
    expect(await screen.findByText('No source is connected yet')).toBeInTheDocument();
    expect(add()).toBeInTheDocument();
  });

  it('says it could not load, keeps nothing half-shown, and tries again', async () => {
    const user = userEvent.setup();
    show({ failList: true });
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your sources');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('listitem', { name: 'github.com' })).toBeInTheDocument();
  });
});

describe('adding a source', () => {
  it('connects github.com with no address to type, and names no token field', async () => {
    const user = userEvent.setup();
    const api = show({ sources: [] });
    await user.click(await screen.findByRole('button', { name: 'Add a source' }));
    expect(screen.getByRole('combobox', { name: 'Edition' })).toHaveValue('github.com');
    expect(screen.queryByLabelText(/address/i)).toBeNull();
    expect(document.querySelector('input[type="password"]')).toBeNull();
    expect(screen.getByText(/Never paste a token here/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(api.added).toEqual([{ platform: 'github', edition: 'github.com', url: 'github.com' }]);
    expect(await screen.findByRole('listitem', { name: 'github.com' })).toBeInTheDocument();
    expect(screen.getByRole('status', { hidden: true, name: '' })).toBeDefined();
    expect(screen.queryByRole('form', { name: 'Add a source' })).toBeNull();
    await waitFor(() => expect(add()).toHaveFocus());
  });

  it('asks for the address of an Enterprise Server and sends it with the credential name', async () => {
    const user = userEvent.setup();
    const api = show({ sources: [] });
    await user.click(await screen.findByRole('button', { name: 'Add a source' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Edition' }), 'ghes');
    await user.type(screen.getByLabelText('Host address'), 'ghe.contoso.test');
    await user.type(screen.getByLabelText('Credential (optional)'), 'work-token');
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(api.added).toEqual([{ platform: 'github', edition: 'ghes', url: 'ghe.contoso.test', credentialRef: 'work-token' }]);
  });

  it('offers Azure DevOps Services and asks for the organisation address', async () => {
    const user = userEvent.setup();
    const api = show({ sources: [] });
    await user.click(await screen.findByRole('button', { name: 'Add a source' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Platform' }), 'ado');
    expect(within(screen.getByRole('combobox', { name: 'Edition' })).getAllByRole('option').map((o) => o.textContent)).toEqual(['Azure DevOps Services']);
    await user.type(screen.getByLabelText('Organisation address'), 'dev.azure.com/contoso');
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(api.added).toEqual([{ platform: 'ado', edition: 'ado-services', url: 'dev.azure.com/contoso' }]);
    expect(await screen.findByRole('listitem', { name: 'contoso' })).toBeInTheDocument();
  });

  it('shows the service\'s reason when the credential is refused, keeps the form, and adds nothing', async () => {
    const user = userEvent.setup();
    show({ sources: [], failAdd: new ApiError(422, 'credential-rejected', 'The platform did not accept this credential. It may have expired or been revoked: check it in Settings.') });
    await user.click(await screen.findByRole('button', { name: 'Add a source' }));
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('did not accept this credential');
    expect(screen.getByRole('form', { name: 'Add a source' })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Connected sources' })).toBeNull();
  });

  it('can be cancelled', async () => {
    const user = userEvent.setup();
    show({ sources: [] });
    await user.click(await screen.findByRole('button', { name: 'Add a source' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('form', { name: 'Add a source' })).toBeNull();
  });
});

describe('rediscover and remove', () => {
  it('rediscovers one source and says what it found', async () => {
    const user = userEvent.setup();
    const api = show();
    await user.click(await screen.findByRole('button', { name: 'Rediscover github.com' }));
    expect(api.rediscovered).toEqual(['gh:github.com']);
    await waitFor(() => expect(screen.getByRole('status', { name: '' , hidden: true })).toBeDefined());
    expect(await screen.findByText('Rediscovered github.com: 2 organisations and 3 repositories.')).toBeInTheDocument();
    expect(within(card('github.com')).getByText(/Discovered just now/)).toBeInTheDocument();
  });

  it('says why a rediscovery failed and leaves the source as it was', async () => {
    const user = userEvent.setup();
    show({ failRediscover: new ApiError(502, 'unreachable', 'The host could not be reached.') });
    await user.click(await screen.findByRole('button', { name: 'Rediscover github.com' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The host could not be reached.');
    expect(card('github.com')).toBeInTheDocument();
  });

  it('asks before it removes, says what goes, and keeps the source on "Keep it"', async () => {
    const user = userEvent.setup();
    const api = show();
    await user.click(await screen.findByRole('button', { name: 'Remove github.com' }));
    const group = screen.getByRole('group', { name: 'Remove github.com' });
    expect(group).toHaveTextContent('Its discovered tree and cached pull requests are deleted from this machine. Nothing changes on GitHub.');
    await user.click(within(group).getByRole('button', { name: 'Keep it' }));
    expect(api.removed).toEqual([]);
    expect(card('github.com')).toBeInTheDocument();
  });

  it('removes a source once confirmed, and moves focus to Add a source', async () => {
    const user = userEvent.setup();
    const api = show();
    await user.click(await screen.findByRole('button', { name: 'Remove github.com' }));
    await user.click(screen.getByRole('button', { name: 'Remove github.com and its cached data' }));
    expect(api.removed).toEqual(['gh:github.com']);
    await waitFor(() => expect(screen.queryByRole('listitem', { name: 'github.com' })).toBeNull());
    expect(screen.getByRole('listitem', { name: 'contoso' })).toBeInTheDocument();
    await waitFor(() => expect(add()).toHaveFocus());
  });

  it('says when a removal failed, and keeps the source', async () => {
    const user = userEvent.setup();
    show({ failRemove: new ApiError(500, 'internal', 'The service had a problem.') });
    await user.click(await screen.findByRole('button', { name: 'Remove github.com' }));
    await user.click(screen.getByRole('button', { name: 'Remove github.com and its cached data' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The service had a problem.');
    expect(card('github.com')).toBeInTheDocument();
  });
});
