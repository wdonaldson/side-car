// @vitest-environment jsdom
import './test-setup.js';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError, type DataStateResponse } from '@prdash/shared';
import { NoDataProvider, type NoDataSupport } from '../../ui/index.js';
import { describe, expect, it, vi } from 'vitest';
import { IdentityPanel, type LiveSubscribe } from './IdentityPanel.js';
import { APART, LIMITED, LINKED, NONE, SUGGESTED, fakeIdentityApi } from './identity-fixtures.js';

// F01 T030: the identity panel. Fictional data; the service is faked at the three directory routes.

const show = (opts: Parameters<typeof fakeIdentityApi>[0] = {}) => {
  const api = fakeIdentityApi(opts);
  render(<IdentityPanel api={api} />);
  return api;
};
const card = (name: string) => screen.getByRole('listitem', { name });

describe('your accounts', () => {
  it('shows who you are on each source, with the email and whether the platform vouches for it', async () => {
    show({ directory: APART });
    const gh = within(await screen.findByRole('listitem', { name: 'github.com' }));
    expect(gh.getByText('priya-raman')).toBeInTheDocument();
    expect(gh.getByText(/priya\.raman@contoso\.example/)).toBeInTheDocument();
    expect(gh.getByText('Verified')).toBeInTheDocument();
    expect(within(card('contoso')).getByText('priya.raman@contoso.example', { selector: 'strong' })).toBeInTheDocument();
  });

  it('says which other account is the same person once linked', async () => {
    show();
    const gh = within(await screen.findByRole('listitem', { name: 'github.com' }));
    expect(gh.getByText('Same person as priya.raman@contoso.example on contoso')).toBeInTheDocument();
  });

  it('says a source has no account recorded yet', async () => {
    show({ directory: { ...APART, accounts: [] } });
    expect((await screen.findAllByText(/No account is recorded for this source yet/)).length).toBe(2);
  });
});

describe('what degrades when the credential cannot read groups (AC-F01-6.3)', () => {
  it('names each feature, how it degrades and what would fix it, on the source that has the problem only', async () => {
    show({ directory: LIMITED });
    const gh = within(await screen.findByRole('listitem', { name: 'github.com' }));
    const note = within(gh.getByRole('group', { name: 'What degrades on github.com' }));
    expect(note.getByText('Cannot read teams or groups')).toBeInTheDocument();
    expect(note.getByText(/not recognised as yours/)).toBeInTheDocument();
    expect(note.getByText(/do not match you/)).toBeInTheDocument();
    expect(note.getByText(/is blank|are blank|blank/)).toBeInTheDocument();
    expect(note.getByText(/read:org/)).toBeInTheDocument();
    expect(within(card('contoso')).queryByRole('group')).toBeNull();
  });

  it('says nothing when groups are readable', async () => {
    show();
    await screen.findByRole('listitem', { name: 'github.com' });
    expect(screen.queryByText('Cannot read teams or groups')).toBeNull();
  });
});

describe('people with more than one account', () => {
  it('lists the accounts of a person, marks mine, and says when no one is linked', async () => {
    show();
    const person = within(await screen.findByRole('listitem', { name: 'Priya Raman' }));
    expect(person.getAllByText('You')).toHaveLength(2);
    expect(person.getByRole('button', { name: 'Unlink priya-raman on github.com' })).toBeInTheDocument();
  });

  it('says so when no account is linked yet', async () => {
    show({ directory: APART });
    expect(await screen.findByText('No account is linked to another yet.')).toBeInTheDocument();
  });

  it('unlinks an account: the person ends, and the panel says it will not be linked again by itself', async () => {
    const api = show();
    await userEvent.click(await screen.findByRole('button', { name: 'Unlink priya-raman on github.com' }));
    await waitFor(() => expect(screen.getByText('No account is linked to another yet.')).toBeInTheDocument());
    expect(api.unlinked).toEqual([{ sourceId: 'gh:github.com', platformUserId: 'U_priya' }]);
    expect(screen.getByText(/It will not be linked to them again unless you do it/)).toBeInTheDocument();
  });

  it('says when an unlink failed and changes nothing', async () => {
    show({ failWrite: new ApiError(404, 'not-found', 'That account is not known. Sync the source and try again.') });
    await userEvent.click(await screen.findByRole('button', { name: 'Unlink priya-raman on github.com' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That account is not known');
    expect(card('Priya Raman')).toBeInTheDocument();
  });
});

describe('suggested links', () => {
  it('suggests accounts that share an address a platform does not vouch for, and links them when asked', async () => {
    const api = show({ directory: SUGGESTED });
    expect(await screen.findByText(/jun-takeda on github\.com and jun\.takeda@contoso\.example on contoso share the address jun@acme\.example/)).toBeInTheDocument();
    expect(screen.getByText(/stay apart until you say so/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Link jun-takeda on github.com and jun.takeda@contoso.example on contoso' }));
    await waitFor(() => expect(screen.getByText('No other accounts look like the same person.')).toBeInTheDocument());
    expect(api.linked).toHaveLength(1);
    expect(card('Jun Takeda')).toBeInTheDocument();
  });

  it('says so when nothing looks like the same person', async () => {
    show({ directory: APART });
    expect(await screen.findByText('No other accounts look like the same person.')).toBeInTheDocument();
  });
});

describe('linking two accounts yourself', () => {
  it('links the two accounts you choose, with different emails or not', async () => {
    const api = show({ directory: APART });
    const form = within(await screen.findByRole('form', { name: 'Link two accounts' }));
    await userEvent.selectOptions(form.getByRole('combobox', { name: 'First account' }), 'priya-raman on github.com');
    await userEvent.selectOptions(form.getByRole('combobox', { name: 'Second account' }), 'priya.raman@contoso.example on contoso');
    await userEvent.click(form.getByRole('button', { name: 'Link these accounts' }));
    await waitFor(() => expect(screen.getByRole('listitem', { name: 'Priya Raman' })).toBeInTheDocument());
    expect(api.linked).toEqual([{ a: { sourceId: 'gh:github.com', platformUserId: 'U_priya' }, b: { sourceId: 'ado:dev.azure.com/contoso', platformUserId: 'A_priya' } }]);
  });

  it('asks for two accounts when one is missing, and says why the service refused', async () => {
    show({ directory: APART, failWrite: new ApiError(400, 'same-account', 'An account cannot be linked to itself.') });
    const form = within(await screen.findByRole('form', { name: 'Link two accounts' }));
    await userEvent.click(form.getByRole('button', { name: 'Link these accounts' }));
    expect(await form.findByRole('alert')).toHaveTextContent('Choose two accounts.');
    await userEvent.selectOptions(form.getByRole('combobox', { name: 'First account' }), 'priya-raman on github.com');
    await userEvent.selectOptions(form.getByRole('combobox', { name: 'Second account' }), 'priya-raman on github.com');
    await userEvent.click(form.getByRole('button', { name: 'Link these accounts' }));
    expect(await form.findByRole('alert')).toHaveTextContent('cannot be linked to itself');
  });
});

describe('the states', () => {
  it('says what to do when no source is connected', async () => {
    show({ directory: NONE });
    expect(await screen.findByText('No identity yet')).toBeInTheDocument();
  });

  // F18 T038 (AC-F18-8.2, 8.7): the empty panel says why through the one component, from the data state the shell reads.
  const support = (data: DataStateResponse): NoDataSupport => ({ read: { state: 'ready', data }, sample: false, canSample: true, act: vi.fn() });
  const showWith = (s: NoDataSupport) => render(<NoDataProvider value={s}><IdentityPanel api={fakeIdentityApi({ directory: NONE })} /></NoDataProvider>);

  it('with no source says so, without a way out of Settings or sample data @AC-F18-8.7', async () => {
    showWith(support({ phase: 'no-source', sources: [], openPrs: null }));
    expect(await screen.findByText('No source yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /sample data|Open Settings/ })).toBeNull();
  });

  it('with a source connected but no identity read yet, never says that no source is connected @AC-F18-8.2', async () => {
    showWith(support({ phase: 'first-sync', sources: [{ sourceId: 'gh:a', displayName: 'Contoso', state: 'syncing', credential: 'unknown' }], openPrs: null }));
    expect(await screen.findByText('Reading your pull requests from Contoso')).toBeInTheDocument();
    expect(screen.queryByText(/No source/i)).toBeNull();
  });

  it('says it could not load, keeps nothing, and tries again', async () => {
    show({ failRead: true });
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your accounts');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('listitem', { name: 'github.com' })).toBeInTheDocument();
  });

  it('shows a loading state first', () => {
    show();
    expect(screen.getByText('Loading your accounts')).toBeInTheDocument();
  });
});

describe('reading again when the service says the directory changed', () => {
  /** A live channel the test pushes keys into. */
  const channel = () => {
    const listeners = new Set<(keys: readonly string[]) => void>();
    const live: LiveSubscribe = (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    return { live, push: (keys: string[]) => listeners.forEach((l) => l(keys)), count: () => listeners.size };
  };

  it('shows a new account in place, without a loading state, when the directory key comes', async () => {
    const api = fakeIdentityApi({ directory: APART });
    const c = channel();
    const { unmount } = render(<IdentityPanel api={api} live={c.live} />);
    expect(await screen.findByText('No account is linked to another yet.')).toBeInTheDocument();
    // The worker links the two accounts: the panel is told to read again.
    await api.linkAccounts({ a: { sourceId: 'gh:github.com', platformUserId: 'U_priya' }, b: { sourceId: 'ado:dev.azure.com/contoso', platformUserId: 'A_priya' } });
    c.push(['directory']);
    expect(await screen.findByRole('listitem', { name: 'Priya Raman' })).toBeInTheDocument();
    expect(screen.queryByText('Loading your accounts')).toBeNull();
    unmount();
    expect(c.count()).toBe(0);
  });

  it('ignores keys that are not the directory', async () => {
    const api = fakeIdentityApi({ directory: APART });
    const c = channel();
    render(<IdentityPanel api={api} live={c.live} />);
    await screen.findByText('No account is linked to another yet.');
    const reads = vi.spyOn(api, 'directory');
    c.push(['sync.status', 'pull-requests']);
    await Promise.resolve();
    expect(reads).not.toHaveBeenCalled();
  });

  it('keeps what is shown when the read fails', async () => {
    const api = fakeIdentityApi({ directory: LINKED });
    const c = channel();
    render(<IdentityPanel api={api} live={c.live} />);
    await screen.findByRole('listitem', { name: 'Priya Raman' });
    vi.spyOn(api, 'directory').mockRejectedValue(new ApiError(500, 'internal', 'The service had a problem.'));
    c.push(['directory']);
    await waitFor(() => expect(api.directory).toHaveBeenCalled());
    expect(screen.getByRole('listitem', { name: 'Priya Raman' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
