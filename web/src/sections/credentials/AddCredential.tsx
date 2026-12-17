import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, type CreateCredentialRequest, type CredentialView, type SourceView } from '@prdash/shared';
import { Button } from '../../ui/index.js';
import { HOLDER_NAME, KIND_NAME, OFFERED_KINDS, PURPOSE_NAME, scopeRefFor } from './labels.js';

type Purpose = CredentialView['purpose'];
type Kind = CredentialView['kind'];
type Holder = CredentialView['holder'];

const NEW_SOURCE = '__new';

/** What a person types in each field says where a token is kept: a path, an item name, a tool. None of them takes the token. */
const KIND_HELP: Readonly<Partial<Record<Kind, string>>> = {
  file: 'The app reads this file when it needs the token and never copies it. Keep it readable by you only (mode 600).',
  'ssh-key': 'The private key file git uses. The app never reads it; git does.',
  keychain: 'Create the item yourself in Keychain Access (or with the security tool). The app never asks for the token and reads the item when it needs it.',
  'cli-login': 'The app asks the tool for its token when it needs it. Sign in first with "gh auth login" or "az login".',
  'ssh-agent': 'git uses the keys already loaded in your SSH agent. Nothing is stored.',
  'api-token': 'git is given the platform token of the API credential for the same source, through a helper, never in an address.',
};

const messageOf = (e: unknown): string => (e instanceof ApiError ? e.message : 'The service did not answer. Nothing was saved.');

export interface AddCredentialProps {
  sources: readonly SourceView[];
  credentials: readonly CredentialView[];
  /** The one write: the same call the API gives anyone, so no check lives only on this page. */
  create: (body: CreateCredentialRequest) => Promise<CredentialView>;
  onAdded: (c: CredentialView) => void;
  onCancel: () => void;
}

/**
 * Adds a credential reference (F12 US1, AC-F12-1.2). Every field names where a token is kept (a path, an item, a tool) or says
 * something about it (a name, an expiry date, whose account it is). There is no field for the token itself, and a value that looks
 * like one is refused by the service in words that do not repeat it; the field it was typed in is then cleared.
 */
export function AddCredential({ sources, credentials, create, onAdded, onCancel }: AddCredentialProps) {
  const [purpose, setPurpose] = useState<Purpose>('api');
  const [scope, setScope] = useState<string>(sources[0]?.id ?? 'gh:github.com');
  const [platform, setPlatform] = useState<'github' | 'ado'>('github');
  const [edition, setEdition] = useState('github.com');
  const [address, setAddress] = useState('');
  const [kind, setKind] = useState<Kind>('file');
  const [path, setPath] = useState('');
  const [item, setItem] = useState('');
  const [account, setAccount] = useState('');
  const [tool, setTool] = useState<'gh' | 'az'>('gh');
  const [host, setHost] = useState('');
  const [reference, setReference] = useState('');
  const [typedName, setTypedName] = useState<string | undefined>();
  const [expires, setExpires] = useState('');
  const [holder, setHolder] = useState<Holder>('personal');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  const first = useRef<HTMLSelectElement>(null);
  useEffect(() => first.current?.focus(), []);

  const scopeRef = scope === NEW_SOURCE ? scopeRefFor(platform, edition, address) : scope;
  const scopeName = scope === NEW_SOURCE ? (scopeRef ?? '').replace(/^(gh|ado):/, '') : (sources.find((s) => s.id === scope)?.displayName ?? scope.replace(/^(gh|ado):/, ''));
  const apiForScope = credentials.filter((c) => c.purpose === 'api' && c.scopeRef === scopeRef);
  const suggested = `${scopeName} ${KIND_NAME[kind].replace(/^(An?|The) /, '').toLowerCase()}`.trim();
  const name = typedName ?? suggested;

  const choosePurpose = (p: Purpose) => {
    setPurpose(p);
    setKind(OFFERED_KINDS[p][0] ?? 'file');
    setProblem(undefined);
  };
  const choosePlatform = (p: 'github' | 'ado') => {
    setPlatform(p);
    setEdition(p === 'github' ? 'github.com' : 'ado-services');
  };

  const locator = ((): string => {
    switch (kind) {
      case 'file':
      case 'ssh-key':
        return path.trim();
      case 'keychain':
        return account.trim() === '' ? item.trim() : `${item.trim()}|${account.trim()}`;
      case 'cli-login':
        return host.trim() === '' ? tool : `${tool} ${host.trim()}`;
      case 'api-token':
        return reference !== '' ? reference : (apiForScope[0]?.id ?? '');
      default:
        return '';
    }
  })();

  const clearTyped = () => {
    setPath('');
    setItem('');
    setAccount('');
    setHost('');
    setTypedName(undefined);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (scopeRef === undefined) {
      setProblem(platform === 'ado' ? 'Give the organisation address, such as dev.azure.com/contoso.' : 'Give the host address.');
      return;
    }
    const day = expires === '' ? undefined : Date.parse(`${expires}T00:00:00Z`);
    if (day !== undefined && !Number.isFinite(day)) {
      setProblem('The expiry date is not a date.');
      return;
    }
    setBusy(true);
    setProblem(undefined);
    try {
      const made = await create({ name, scopeRef, purpose, kind, locator, holder, ...(day === undefined ? {} : { expiresAt: day }) });
      onAdded(made);
    } catch (error) {
      setProblem(messageOf(error));
      // Whatever was typed might be the very thing the service refused: it does not stay on the page.
      if (error instanceof ApiError && error.code === 'looks-like-secret') clearTyped();
    } finally {
      setBusy(false);
    }
  };

  const onlyBorrowed = kind === 'api-token' && apiForScope.length === 0;

  return (
    <form className="cred-form" onSubmit={(e) => void submit(e)} aria-label="Add a credential">
      <label className="cred-field">
        <span>What it is for</span>
        <select ref={first} value={purpose} onChange={(e) => choosePurpose(e.target.value as Purpose)}>
          {(['api', 'git'] as const).map((p) => (
            <option key={p} value={p}>
              {p === 'api' ? 'Reading pull requests (the platform API)' : 'Cloning and fetching (git)'}
            </option>
          ))}
        </select>
      </label>

      <label className="cred-field">
        <span>Source</span>
        <select value={scope} onChange={(e) => setScope(e.target.value)}>
          {sources.map((s) => (
            <option key={s.id} value={s.id}>
              {s.displayName}
            </option>
          ))}
          {sources.some((s) => s.id === 'gh:github.com') ? null : <option value="gh:github.com">github.com</option>}
          <option value={NEW_SOURCE}>A source that is not added yet</option>
        </select>
      </label>
      {scope === NEW_SOURCE ? (
        <>
          <label className="cred-field">
            <span>Platform</span>
            <select value={platform} onChange={(e) => choosePlatform(e.target.value as 'github' | 'ado')}>
              <option value="github">GitHub</option>
              <option value="ado">Azure DevOps</option>
            </select>
          </label>
          {platform === 'github' ? (
            <label className="cred-field">
              <span>Edition</span>
              <select value={edition} onChange={(e) => setEdition(e.target.value)}>
                <option value="github.com">GitHub.com</option>
                <option value="ghec">GitHub Enterprise Cloud</option>
                <option value="ghes">GitHub Enterprise Server</option>
              </select>
            </label>
          ) : null}
          {platform === 'ado' || edition !== 'github.com' ? (
            <label className="cred-field cred-field--wide">
              <span>{platform === 'ado' ? 'Organisation address' : 'Host address'}</span>
              <input type="text" inputMode="url" autoComplete="off" spellCheck={false} value={address} onChange={(e) => setAddress(e.target.value)} placeholder={platform === 'ado' ? 'dev.azure.com/contoso' : 'github.contoso.test'} />
            </label>
          ) : null}
        </>
      ) : null}

      <label className="cred-field">
        <span>Where the token is kept</span>
        <select value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
          {OFFERED_KINDS[purpose].map((k) => (
            <option key={k} value={k}>
              {KIND_NAME[k]}
            </option>
          ))}
        </select>
      </label>

      {kind === 'file' || kind === 'ssh-key' ? (
        <label className="cred-field cred-field--wide">
          <span>{kind === 'file' ? 'Path to the token file' : 'Path to the key file'}</span>
          <input type="text" autoComplete="off" spellCheck={false} value={path} onChange={(e) => setPath(e.target.value)} placeholder={kind === 'file' ? '~/.config/prdash/github-token' : '~/.ssh/id_ed25519'} />
        </label>
      ) : null}
      {kind === 'keychain' ? (
        <>
          <label className="cred-field">
            <span>Keychain item name</span>
            <input type="text" autoComplete="off" spellCheck={false} value={item} onChange={(e) => setItem(e.target.value)} placeholder="prdash-github" />
          </label>
          <label className="cred-field">
            <span>Account name (optional)</span>
            <input type="text" autoComplete="off" spellCheck={false} value={account} onChange={(e) => setAccount(e.target.value)} placeholder="priya" />
          </label>
        </>
      ) : null}
      {kind === 'cli-login' ? (
        <>
          <label className="cred-field">
            <span>Tool</span>
            <select value={tool} onChange={(e) => setTool(e.target.value as 'gh' | 'az')}>
              <option value="gh">gh (GitHub CLI)</option>
              <option value="az">az (Azure CLI)</option>
            </select>
          </label>
          <label className="cred-field">
            <span>Host (optional)</span>
            <input type="text" autoComplete="off" spellCheck={false} value={host} onChange={(e) => setHost(e.target.value)} placeholder="github.contoso.test" />
          </label>
        </>
      ) : null}
      {kind === 'api-token' ? (
        <label className="cred-field cred-field--wide">
          <span>API credential to borrow the token from</span>
          <select value={reference !== '' ? reference : (apiForScope[0]?.id ?? '')} onChange={(e) => setReference(e.target.value)} disabled={onlyBorrowed}>
            {apiForScope.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
            {onlyBorrowed ? <option value="">No API credential for this source yet</option> : null}
          </select>
        </label>
      ) : null}
      <p className="cred-hint cred-field--wide">{KIND_HELP[kind]}</p>

      <label className="cred-field cred-field--wide">
        <span>Name</span>
        <input type="text" autoComplete="off" spellCheck={false} value={name} onChange={(e) => setTypedName(e.target.value)} />
      </label>
      <label className="cred-field">
        <span>Whose account is it?</span>
        <select value={holder} onChange={(e) => setHolder(e.target.value as Holder)}>
          {(Object.keys(HOLDER_NAME) as Holder[]).map((h) => (
            <option key={h} value={h}>
              {HOLDER_NAME[h]}
            </option>
          ))}
        </select>
      </label>
      <label className="cred-field">
        <span>Expires on (optional)</span>
        <input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
      </label>
      <p className="cred-hint cred-field--wide">Never paste a token into any of these fields. They say where it is kept, and the app reads it from there.</p>

      {problem === undefined ? null : (
        <p className="cred-error cred-field--wide" role="alert">
          {problem}
        </p>
      )}
      <div className="cred-actions cred-field--wide">
        <Button type="submit" variant="primary" loading={busy}>
          {busy ? 'Saving…' : `Add this ${PURPOSE_NAME[purpose]} credential`}
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
