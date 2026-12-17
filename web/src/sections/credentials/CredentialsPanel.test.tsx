// @vitest-environment jsdom
import './test-setup.js';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError, LIVE_KEY_CREDENTIALS } from '@prdash/shared';
import { describe, expect, it } from 'vitest';
import { CredentialsPanel, type LiveSubscribe } from './CredentialsPanel.js';
import { ADO_KEYCHAIN, EXPIRED, GH_LOGIN, GITHUB_FILE, GIT_KEY, NOW, TEST_OK, TEST_RATE_LIMITED, TEST_REJECTED, fakeCredentialsApi } from './credentials-fixtures.js';
import { inLocalTime, scopeRefFor } from './labels.js';

// F12 T017 (AC-F12-1.2, AC-F12-2.1): the Credentials panel. Fictional data; the service is faked at its routes.

const show = (opts: Parameters<typeof fakeCredentialsApi>[0] = {}) => {
  const api = fakeCredentialsApi(opts);
  render(<CredentialsPanel api={api} now={() => NOW} />);
  return api;
};
const row = (name: string) => screen.getByRole('listitem', { name });
const openAdd = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole('button', { name: 'Add a credential' }));
  return screen.getByRole('form', { name: 'Add a credential' });
};

describe('the list', () => {
  it('shows where each token is kept, whose account it is, what the last test said and when it expires', async () => {
    show({ credentials: [GITHUB_FILE, ADO_KEYCHAIN, GIT_KEY, EXPIRED] });
    const gh = within(await screen.findByRole('listitem', { name: 'Contoso token file' }));
    expect(gh.getByText('A token file')).toBeInTheDocument();
    expect(gh.getByText('Works')).toBeInTheDocument();
    expect(gh.getByText('/home/priya/.config/prdash/github-token')).toBeInTheDocument();
    expect(gh.getByText('Yours, signed in as priya-raman')).toBeInTheDocument();
    expect(gh.getByText('repo, read:org')).toBeInTheDocument();
    expect(gh.getByText('Last tested 1 hour ago')).toBeInTheDocument();
    const ado = within(row('Fabrikam keychain item'));
    expect(ado.getByText('Rejected')).toBeInTheDocument();
    expect(ado.getByText('A service account')).toBeInTheDocument();
    expect(ado.getByText('Expires in 6 days (2026-12-23)')).toBeInTheDocument();
    expect(within(row('Acme old token')).getByText('Expired on 2026-12-14')).toBeInTheDocument();
    expect(within(row('Acme old token')).getByText('Cannot be read')).toBeInTheDocument();
  });

  it('warns about a key file others can read, and says a git failure in the probe\'s words', async () => {
    show({ credentials: [GIT_KEY] });
    const key = within(await screen.findByRole('listitem', { name: 'Contoso ssh key' }));
    expect(key.getByRole('note')).toHaveTextContent('Others in your group can read this file (mode 0640). Make it readable by you only: chmod 600 id_ed25519.');
    expect(key.getByRole('note')).not.toHaveTextContent('/home/priya');
    expect(key.getByText(/Git cannot read contoso\/web-app: the key was refused/)).toBeInTheDocument();
  });

  it('says anyone can read a world-readable file, with the mode and the fix, and says nothing when the file is fine (AC-F12-4.1)', async () => {
    const loose = { ...GITHUB_FILE, status: { ...GITHUB_FILE.status, permsWarning: 'world-readable' as const, permsMode: '0644' } };
    show({ credentials: [loose, { ...GITHUB_FILE, id: 'FINE', name: 'Fine file' }] });
    expect(within(await screen.findByRole('listitem', { name: 'Contoso token file' })).getByRole('note')).toHaveTextContent(/^Anyone on this computer can read this file \(mode 0644\)\. Make it readable by you only: chmod 600 github-token\.$/);
    expect(within(await screen.findByRole('listitem', { name: 'Fine file' })).queryByRole('note')).toBeNull();
  });

  it('says a credential has not been tested, and for a source that is not added, says to add it first', async () => {
    show({ credentials: [GH_LOGIN, { ...GITHUB_FILE, id: 'X', name: 'Lonely', scopeRef: 'gh:nowhere.test' }] });
    const login = within(await screen.findByRole('listitem', { name: 'gh login' }));
    expect(login.getByText('Not tested yet')).toBeInTheDocument();
    expect(login.getByRole('button', { name: 'Test gh login' })).toBeInTheDocument();
    const lonely = within(row('Lonely'));
    expect(lonely.queryByRole('button', { name: /^Test/ })).toBeNull();
    expect(lonely.getByText(/add this source in Sources/)).toBeInTheDocument();
  });

  it('says when there is none, loading fails and offers to try again', async () => {
    show({ credentials: [], failList: true });
    expect(await screen.findByRole('alert')).toHaveTextContent('The service did not answer.');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No credential is set up yet')).toBeInTheDocument();
  });
});

describe('adding a credential', () => {
  it('adds a token file for a source, naming the path and never a token', async () => {
    const user = userEvent.setup();
    const api = show({ credentials: [] });
    const form = within(await openAdd(user));
    await user.selectOptions(form.getByRole('combobox', { name: 'Source' }), 'gh:github.com');
    await user.type(form.getByLabelText('Path to the token file'), '~/.config/prdash/github-token');
    await user.click(form.getByRole('button', { name: /^Add this Platform API credential/ }));
    expect(api.created).toEqual([{ name: 'github.com token file', scopeRef: 'gh:github.com', purpose: 'api', kind: 'file', locator: '~/.config/prdash/github-token', holder: 'personal' }]);
    expect(await screen.findByRole('listitem', { name: 'github.com token file' })).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Add a credential' })).toBeNull();
  });

  it('adds a gh login for an Enterprise Server host, with the holder and an expiry date', async () => {
    const user = userEvent.setup();
    const api = show({ credentials: [] });
    const form = within(await openAdd(user));
    await user.selectOptions(form.getByRole('combobox', { name: 'Source' }), 'gh:ghe.contoso.test');
    await user.selectOptions(form.getByRole('combobox', { name: 'Where the token is kept' }), 'cli-login');
    await user.type(form.getByLabelText('Host (optional)'), 'ghe.contoso.test');
    await user.selectOptions(form.getByRole('combobox', { name: 'Whose account is it?' }), 'service');
    await user.type(form.getByLabelText('Expires on (optional)'), '2027-03-01');
    await user.click(form.getByRole('button', { name: /^Add this/ }));
    expect(api.created).toEqual([{ name: 'ghe.contoso.test command-line login', scopeRef: 'gh:ghe.contoso.test', purpose: 'api', kind: 'cli-login', locator: 'gh ghe.contoso.test', holder: 'service', expiresAt: Date.UTC(2027, 2, 1) }]);
  });

  it('keeps a credential for a source that is not added yet under the key the source will have', async () => {
    const user = userEvent.setup();
    const api = show({ credentials: [] });
    const form = within(await openAdd(user));
    await user.selectOptions(form.getByRole('combobox', { name: 'Source' }), '__new');
    await user.selectOptions(form.getByRole('combobox', { name: 'Platform' }), 'ado');
    await user.type(form.getByLabelText('Organisation address'), 'https://dev.azure.com/Fabrikam/');
    await user.selectOptions(form.getByRole('combobox', { name: 'Where the token is kept' }), 'cli-login');
    await user.selectOptions(form.getByRole('combobox', { name: 'Tool' }), 'az');
    await user.click(form.getByRole('button', { name: /^Add this/ }));
    expect(api.created).toMatchObject([{ scopeRef: 'ado:dev.azure.com/Fabrikam', kind: 'cli-login', locator: 'az' }]);
  });

  it('offers only what applies: the API kinds, then git kinds, with the platform token borrowed from the API credential of the same source', async () => {
    const user = userEvent.setup();
    const api = show({ credentials: [GITHUB_FILE] });
    const form = within(await openAdd(user));
    const kinds = () => within(form.getByRole('combobox', { name: 'Where the token is kept' })).getAllByRole('option').map((o) => o.textContent);
    expect(kinds()).toEqual(['A token file', 'A command-line login', 'A keychain item']);
    await user.selectOptions(form.getByRole('combobox', { name: 'What it is for' }), 'git');
    expect(kinds()).toEqual(['The platform token, over HTTPS', 'An SSH key file', 'The SSH agent']);
    await user.selectOptions(form.getByRole('combobox', { name: 'Source' }), 'gh:github.com');
    await user.click(form.getByRole('button', { name: /^Add this Git credential/ }));
    expect(api.created).toMatchObject([{ purpose: 'git', kind: 'api-token', locator: GITHUB_FILE.id }]);
  });

  it('has no field that accepts a token: no password field, and a hint that says never to paste one (AC-F12-1.2)', async () => {
    const user = userEvent.setup();
    show({ credentials: [] });
    const form = await openAdd(user);
    for (const kind of ['file', 'cli-login', 'keychain']) {
      await user.selectOptions(within(form).getByRole('combobox', { name: 'Where the token is kept' }), kind);
      const fields = Array.from(form.querySelectorAll('input'));
      expect(fields.map((f) => f.type).filter((t) => t !== 'text' && t !== 'date')).toEqual([]);
      expect(fields.some((f) => /token$|^token|secret|password|key value/i.test(f.getAttribute('aria-label') ?? '') || f.closest('label')?.textContent === 'Token')).toBe(false);
    }
    expect(within(form).getByText(/Never paste a token into any of these fields/)).toBeInTheDocument();
  });

  it('refuses a pasted token in the words the service gives, repeats none of it, and clears what was typed', async () => {
    const user = userEvent.setup();
    const pasted = `ghp_${'a1B2'.repeat(9)}`;
    const api = show({ credentials: [], failCreate: new ApiError(422, 'looks-like-secret', 'That looks like a secret. Name where it is kept instead.') });
    const form = within(await openAdd(user));
    await user.type(form.getByLabelText('Path to the token file'), pasted);
    await user.click(form.getByRole('button', { name: /^Add this/ }));
    expect(await form.findByRole('alert')).toHaveTextContent('That looks like a secret. Name where it is kept instead.');
    expect(form.getByLabelText('Path to the token file')).toHaveValue('');
    expect(document.body.textContent).not.toContain(pasted);
    expect(api.created).toHaveLength(1);
  });

  it('shows the service\'s reason when it refuses, and keeps what was typed', async () => {
    const user = userEvent.setup();
    show({ credentials: [], failCreate: new ApiError(409, 'duplicate', 'This place already has a credential for that purpose. Remove it first to set up another.') });
    const form = within(await openAdd(user));
    await user.type(form.getByLabelText('Path to the token file'), '~/token');
    await user.click(form.getByRole('button', { name: /^Add this/ }));
    expect(await form.findByRole('alert')).toHaveTextContent('already has a credential');
    expect(form.getByLabelText('Path to the token file')).toHaveValue('~/token');
  });

  it('asks for an address before it can name a source that is not added yet', async () => {
    const user = userEvent.setup();
    const api = show({ credentials: [] });
    const form = within(await openAdd(user));
    await user.selectOptions(form.getByRole('combobox', { name: 'Source' }), '__new');
    await user.selectOptions(form.getByRole('combobox', { name: 'Platform' }), 'ado');
    await user.type(form.getByLabelText('Path to the token file'), '~/t');
    await user.click(form.getByRole('button', { name: /^Add this/ }));
    expect(await form.findByRole('alert')).toHaveTextContent('Give the organisation address');
    expect(api.created).toEqual([]);
  });

  it('cancels without adding', async () => {
    const user = userEvent.setup();
    const api = show({ credentials: [] });
    const form = within(await openAdd(user));
    await user.click(form.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('form', { name: 'Add a credential' })).toBeNull();
    expect(api.created).toEqual([]);
  });
});

describe('Test (AC-F12-2.1)', () => {
  it('shows each check with its phrase and, for a git check that was not run, says not tested rather than a pass', async () => {
    const user = userEvent.setup();
    const api = show({
      credentials: [GITHUB_FILE],
      test: { ...TEST_OK, checks: [...TEST_OK.checks.slice(0, 3), { id: 'git', ok: true, phrase: 'No repository has been found to read with git yet.', skipped: true }] },
    });
    await user.click(await screen.findByRole('button', { name: 'Test Contoso token file' }));
    const checks = within(await screen.findByRole('list', { name: 'Test of Contoso token file' }));
    expect(api.tested).toEqual(['gh:github.com']);
    expect(checks.getByText('Signed in as priya-raman.')).toBeInTheDocument();
    expect(checks.getByText('It may do: repo, read:org.')).toBeInTheDocument();
    const git = checks.getAllByRole('listitem')[3];
    expect(git).toHaveTextContent('Not tested. No repository has been found to read with git yet.');
    expect(git).not.toHaveTextContent('Passed');
    expect(checks.getAllByRole('listitem')[0]).toHaveTextContent('Passed: Signed in as priya-raman.');
  });

  it('says what failed and what to do', async () => {
    const user = userEvent.setup();
    show({ credentials: [GITHUB_FILE], test: TEST_REJECTED });
    await user.click(await screen.findByRole('button', { name: 'Test Contoso token file' }));
    const checks = within(await screen.findByRole('list', { name: 'Test of Contoso token file' }));
    expect(checks.getByText('The platform rejected this credential.')).toBeInTheDocument();
    expect(checks.getByText(/Renew the token, update where it is kept, then Test again\./)).toBeInTheDocument();
    expect(checks.getByRole('listitem')).toHaveTextContent('Failed:');
  });

  it('names the organisation that needs single sign-on, or the place it cannot read, with what to do (AC-F12-2.1)', async () => {
    const user = userEvent.setup();
    show({
      credentials: [GITHUB_FILE],
      test: { ...TEST_OK, result: 'sso-required', checks: [{ id: 'identity', ok: true, phrase: 'Signed in as priya-raman.' }, { id: 'access', ok: false, phrase: 'The organisation contoso requires single sign-on for this token.', action: 'Authorise the token for contoso in your account settings, then Test again.' }] },
    });
    await user.click(await screen.findByRole('button', { name: 'Test Contoso token file' }));
    const checks = within(await screen.findByRole('list', { name: 'Test of Contoso token file' }));
    expect(checks.getAllByRole('listitem')[1]).toHaveTextContent('Failed: The organisation contoso requires single sign-on for this token. Authorise the token for contoso in your account settings, then Test again.');
  });

  it('says what to do about the last failed test when its checks are no longer on the page (AC-F12-2.1)', async () => {
    show({ credentials: [{ ...GITHUB_FILE, status: { ...(GITHUB_FILE.status ?? {}), lastTestAt: NOW - 2 * 86_400_000, lastResult: 'rejected', lastResultDetail: 'The platform rejected this credential.' } }] });
    expect(await screen.findByText(/Last tested 2 days ago: The platform rejected this credential\. Renew the token, update where it is kept, then Test again\./)).toBeInTheDocument();
  });

  it('shows a rate limit\'s retry time in the person\'s own time, not UTC', async () => {
    const user = userEvent.setup();
    show({ credentials: [GITHUB_FILE], test: TEST_RATE_LIMITED });
    await user.click(await screen.findByRole('button', { name: 'Test Contoso token file' }));
    const checks = within(await screen.findByRole('list', { name: 'Test of Contoso token file' }));
    const expected = new Date(NOW + 5 * 60_000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    expect(checks.getByText(new RegExp(`The platform is limiting requests, so this could not be tested\\. It allows more at ${expected.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.`))).toBeInTheDocument();
    expect(checks.queryByText(/UTC/)).toBeNull();
    expect(checks.getByText(/Wait, then Test again\./)).toBeInTheDocument();
  });

  it('says so when the service does not answer', async () => {
    const user = userEvent.setup();
    show({ credentials: [GITHUB_FILE], test: new ApiError(409, 'no-credential', 'No credential is set up for this source. Add one in Settings, then try again.') });
    await user.click(await screen.findByRole('button', { name: 'Test Contoso token file' }));
    expect(await within(row('Contoso token file')).findByRole('alert')).toHaveTextContent('No credential is set up for this source');
  });
});

describe('removing', () => {
  it('asks first, says the token itself is not touched, and removes only on the named button', async () => {
    const user = userEvent.setup();
    const api = show({ credentials: [GITHUB_FILE, GIT_KEY] });
    await user.click(await screen.findByRole('button', { name: 'Remove Contoso token file' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove Contoso token file?' });
    expect(within(dialog).getByText(/The token itself, in its file, keychain or login, is not touched/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(api.removed).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Remove Contoso token file' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Remove Contoso token file?' })).getByRole('button', { name: 'Remove Contoso token file' }));
    await waitFor(() => expect(api.removed).toEqual([GITHUB_FILE.id]));
    await waitFor(() => expect(screen.queryByRole('listitem', { name: 'Contoso token file' })).toBeNull());
  });
});

describe('words and keys', () => {
  it('names the source key a credential kept for a source not added yet will have', () => {
    expect(scopeRefFor('github', 'github.com', '')).toBe('gh:github.com');
    expect(scopeRefFor('github', 'ghes', 'https://GitHub.Contoso.test/x')).toBe('gh:github.contoso.test');
    expect(scopeRefFor('github', 'ghec', '')).toBeUndefined();
    expect(scopeRefFor('ado', 'ado-services', 'dev.azure.com/Contoso')).toBe('ado:dev.azure.com/Contoso');
    expect(scopeRefFor('ado', 'ado-services', 'https://dev.azure.com/contoso/')).toBe('ado:dev.azure.com/contoso');
    expect(scopeRefFor('ado', 'ado-services', 'dev.azure.com')).toBeUndefined();
  });

  it('puts the server\'s UTC retry time in local time and leaves other phrases alone', () => {
    const at = Date.UTC(2026, 11, 17, 10, 5);
    expect(inLocalTime('Signed in as priya-raman.', at)).toBe('Signed in as priya-raman.');
    expect(inLocalTime('The platform is limiting requests, so this could not be tested.', undefined)).toBe('The platform is limiting requests, so this could not be tested.');
    expect(inLocalTime('Limited. It allows more at 10:05 UTC.', at)).not.toContain('UTC');
  });
});

describe('reading again when the service says a credential changed (FR-011)', () => {
  const channel = () => {
    const listeners = new Set<(keys: readonly string[]) => void>();
    const live: LiveSubscribe = (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    return { live, push: (keys: string[]) => listeners.forEach((l) => l(keys)), count: () => listeners.size };
  };

  it('shows a new warning in place when the credentials key comes, and ignores other keys', async () => {
    const c = channel();
    const api = fakeCredentialsApi({ credentials: [GITHUB_FILE] });
    let reads = 0;
    const read = api.credentials;
    api.credentials = () => {
      reads += 1;
      return reads === 1 ? read() : Promise.resolve({ credentials: [{ ...GITHUB_FILE, status: { ...GITHUB_FILE.status, permsWarning: 'world-readable' as const, permsMode: '0644' } }] });
    };
    render(<CredentialsPanel api={api} now={() => NOW} live={c.live} />);
    const first = within(await screen.findByRole('listitem', { name: 'Contoso token file' }));
    expect(first.queryByRole('note')).toBeNull();
    c.push(['sync.status', 'directory']);
    await new Promise((r) => setTimeout(r, 30));
    expect(reads).toBe(1);
    c.push([LIVE_KEY_CREDENTIALS]);
    expect(await within(await screen.findByRole('listitem', { name: 'Contoso token file' })).findByRole('note')).toHaveTextContent('Anyone on this computer can read this file (mode 0644)');
    expect(screen.queryByText('Reading credentials…')).toBeNull();
  });

  it('keeps what is shown when the read after a change fails, and stops listening when it goes away', async () => {
    const c = channel();
    const api = fakeCredentialsApi({ credentials: [GITHUB_FILE] });
    let reads = 0;
    const read = api.credentials;
    api.credentials = () => (++reads === 1 ? read() : Promise.reject(new ApiError(500, 'error', 'The service did not answer.')));
    const { unmount } = render(<CredentialsPanel api={api} now={() => NOW} live={c.live} />);
    await screen.findByRole('listitem', { name: 'Contoso token file' });
    c.push([LIVE_KEY_CREDENTIALS]);
    await waitFor(() => expect(reads).toBe(2));
    expect(screen.getByRole('listitem', { name: 'Contoso token file' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    unmount();
    expect(c.count()).toBe(0);
  });
});
