// @vitest-environment jsdom
import './test-setup.js';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@prdash/shared';
import { describe, expect, it } from 'vitest';
import { SourcesPanel } from './SourcesPanel.js';
import { ADO_SOURCE, GITHUB_SOURCE, NOW, UNREACHABLE_SOURCE, fakeSourcesApi, withExclusion } from './sources-fixtures.js';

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
    // Focus comes back on an animation frame, which a busy machine runs late: wait for it for longer than the default second (#683).
    await waitFor(() => expect(add()).toHaveFocus(), { timeout: 5000 });
  });

  it('asks for the address of an Enterprise Server and offers the credential set up for it', async () => {
    const user = userEvent.setup();
    const api = show({ sources: [], credentials: [{ id: 'CRED1', name: 'Contoso token file', scopeRef: 'gh:ghe.contoso.test', purpose: 'api', kind: 'file', locator: '/keep/token', holder: 'personal', createdAt: 1 }, { id: 'CRED2', name: 'Elsewhere', scopeRef: 'gh:other.test', purpose: 'api', kind: 'file', locator: '/keep/other', holder: 'personal', createdAt: 1 }] });
    await user.click(await screen.findByRole('button', { name: 'Add a source' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Edition' }), 'ghes');
    expect(screen.getByText(/No credential is set up for this address yet/)).toBeInTheDocument();
    await user.type(screen.getByLabelText('Host address'), 'ghe.contoso.test');
    const picker = await screen.findByRole('combobox', { name: 'Credential' });
    expect(within(picker).getAllByRole('option').map((o) => o.textContent)).toEqual(['The one set up for this address', 'Contoso token file']);
    await user.selectOptions(picker, 'CRED1');
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(api.added).toEqual([{ platform: 'github', edition: 'ghes', url: 'ghe.contoso.test', credentialRef: 'CRED1' }]);
  });

  it('has no field that takes a token: only a picker over references', async () => {
    const user = userEvent.setup();
    show({ sources: [] });
    await user.click(await screen.findByRole('button', { name: 'Add a source' }));
    const form = screen.getByRole('form', { name: 'Add a source' });
    expect(within(form).queryByLabelText(/token|credential \(optional\)/i)).toBeNull();
    expect(within(form).getByText(/Never paste a token here/)).toBeInTheDocument();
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
    // Focus comes back on an animation frame, which a busy machine runs late: wait for it for longer than the default second (#683).
    await waitFor(() => expect(add()).toHaveFocus(), { timeout: 5000 });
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

describe('excluding what is not wanted', () => {
  const ORG = 'gh:github.com/contoso';
  const REPO = 'gh:github.com/contoso/web-app';
  const row = (gh: ReturnType<typeof within>, name: string) => gh.getByText(name, { selector: '.sync-node__name' }).closest('.sync-node') as HTMLElement;

  it('has a button per readable node that says what it will do, and none where the credential has no access', async () => {
    show();
    const gh = within(await screen.findByRole('listitem', { name: 'github.com' }));
    for (const name of ['contoso', 'web-app', 'billing-api', 'old-tools']) expect(gh.getByRole('button', { name: `Exclude ${name}` })).toHaveAttribute('aria-pressed', 'false');
    expect(gh.queryByRole('button', { name: /acme-sso/ })).toBeNull();
    expect(within(card('contoso')).queryByRole('button', { name: /Payroll/ })).toBeNull();
  });

  it('excludes a repo, says so, and includes it again', async () => {
    const api = show();
    const gh = within(await screen.findByRole('listitem', { name: 'github.com' }));
    await userEvent.click(gh.getByRole('button', { name: 'Exclude web-app' }));
    expect(api.excluded).toEqual([{ id: 'gh:github.com', key: REPO, excluded: true }]);
    expect(await gh.findByRole('button', { name: 'Include web-app' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(row(gh, 'web-app')).getByText('Excluded')).toBeInTheDocument();
    expect(gh.getByRole('button', { name: 'Exclude billing-api' })).toBeInTheDocument();

    await userEvent.click(gh.getByRole('button', { name: 'Include web-app' }));
    expect(await gh.findByRole('button', { name: 'Exclude web-app' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(row(gh, 'web-app')).queryByText('Excluded')).toBeNull();
    expect(api.excluded[1]).toEqual({ id: 'gh:github.com', key: REPO, excluded: false });
  });

  it('shows the repos under an excluded organisation as excluded by it, in words', async () => {
    const api = show();
    const gh = within(await screen.findByRole('listitem', { name: 'github.com' }));
    await userEvent.click(gh.getByRole('button', { name: 'Exclude contoso' }));
    await waitFor(() => expect(within(row(gh, 'web-app')).getByText('Excluded by contoso')).toBeInTheDocument());
    expect(within(row(gh, 'billing-api')).getByText('Excluded by contoso')).toBeInTheDocument();
    expect(within(row(gh, 'contoso')).getByText('Excluded')).toBeInTheDocument();
    expect(api.excluded).toHaveLength(1);
    expect(gh.getByRole('button', { name: 'Include web-app' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('says a repo included again under an excluded organisation was included here', async () => {
    const source = withExclusion(GITHUB_SOURCE, ORG, true);
    const own = { ...source, nodes: source.nodes.map((n) => (n.key === REPO ? { ...n, exclusion: { excluded: false, own: true } } : n)) };
    show({ sources: [own, ADO_SOURCE] });
    const gh = within(await screen.findByRole('listitem', { name: 'github.com' }));
    expect(within(row(gh, 'web-app')).getByText('Included here')).toBeInTheDocument();
    expect(gh.getByRole('button', { name: 'Exclude web-app' })).toBeInTheDocument();
    expect(within(row(gh, 'billing-api')).getByText('Excluded by contoso')).toBeInTheDocument();
  });

  it('names a source or Settings as the origin when the exclusion comes from there', async () => {
    const source = { ...GITHUB_SOURCE, nodes: GITHUB_SOURCE.nodes.map((n) => (n.key === REPO ? { ...n, exclusion: { excluded: true, own: false, by: { key: 'gh:github.com', name: 'github.com', level: 'source' as const } } } : n.key === 'gh:github.com/contoso/billing-api' ? { ...n, exclusion: { excluded: true, own: false, by: { key: 'global', name: 'your settings', level: 'global' as const } } } : n)) };
    show({ sources: [source] });
    const gh = within(await screen.findByRole('listitem', { name: 'github.com' }));
    expect(within(row(gh, 'web-app')).getByText('Excluded by github.com')).toBeInTheDocument();
    expect(within(row(gh, 'billing-api')).getByText('Excluded by your settings')).toBeInTheDocument();
  });

  it('keeps the node as it was and says why when the service refuses', async () => {
    show({ failExclude: new ApiError(502, 'unreachable', 'The service could not save that.') });
    const gh = within(await screen.findByRole('listitem', { name: 'github.com' }));
    await userEvent.click(gh.getByRole('button', { name: 'Exclude web-app' }));
    expect(await gh.findByRole('alert')).toHaveTextContent('The service could not save that.');
    expect(gh.getByRole('button', { name: 'Exclude web-app' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('announces the change for a screen reader', async () => {
    show();
    const gh = within(await screen.findByRole('listitem', { name: 'github.com' }));
    await userEvent.click(gh.getByRole('button', { name: 'Exclude web-app' }));
    await waitFor(() => expect(screen.getAllByRole('status').map((s) => s.textContent).join(' ')).toMatch(/Excluded web-app: sync no longer reads it/));
  });
});
