import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { ApiError, LIVE_KEY_DIRECTORY, type ApiClient, type DirectoryAccount, type DirectoryResponse, type DirectorySource } from '@prdash/shared';
import { Button, EmptyState, ErrorState, LoadingRows, Tag } from '../../ui/index.js';
import './identity.css';

/** What the panel needs of the API client: the three directory routes. */
export type IdentityApi = Pick<ApiClient, 'directory' | 'linkAccounts' | 'unlinkAccount'>;

type Load = { state: 'loading' } | { state: 'ready'; data: DirectoryResponse } | { state: 'failed'; message: string };
type Key = { sourceId: string; platformUserId: string };

const messageOf = (e: unknown, fallback: string): string => (e instanceof ApiError ? e.message : fallback);
const keyOf = (a: Key): string => `${a.sourceId}\u0000${a.platformUserId}`;
const same = (a: Key, b: Key): boolean => keyOf(a) === keyOf(b);

/** "priya-raman on github.com": the account and where it lives, the way every list in the panel names one. */
const nameOf = (a: Pick<DirectoryAccount, 'login' | 'sourceName'>): string => `${a.login} on ${a.sourceName}`;

function EmailLine({ account }: { account: DirectoryAccount }) {
  if (account.email === undefined) return <span className="directory-meta">No email address</span>;
  return (
    <span className="directory-meta">
      {account.email}{' '}
      {account.emailVerified === true ? <Tag tone="success">Verified</Tag> : <Tag>Not verified</Tag>}
    </span>
  );
}

/** What degrades on this source because its credential cannot read groups, how, and what would fix it (AC-F01-6.3). */
function Degraded({ source }: { source: DirectorySource }) {
  if (source.degraded.length === 0) return null;
  return (
    <div className="directory-degraded" role="group" aria-label={`What degrades on ${source.name}`}>
      <p className="directory-degraded__title">
        <Tag tone="warning">Cannot read teams or groups</Tag> These work less well here:
      </p>
      <ul>
        {source.degraded.map((d) => (
          <li key={d.feature}>
            <strong>{d.title}.</strong> {d.effect}
          </li>
        ))}
      </ul>
      <p className="directory-hint">{source.degraded[0]?.fix}</p>
    </div>
  );
}

function SourceRow({ source, data }: { source: DirectorySource; data: DirectoryResponse }) {
  const mine = data.accounts.filter((a) => a.sourceId === source.id && a.isMe);
  return (
    <li className="directory-card" aria-label={source.name}>
      <div className="directory-card__head">
        <h4 className="directory-card__name">{source.name}</h4>
      </div>
      {mine.length === 0 ? (
        <p className="directory-hint">No account is recorded for this source yet. It appears after the next sync.</p>
      ) : (
        mine.map((a) => {
          const person = data.people.find((p) => p.id === a.personId);
          const others = person?.accounts.filter((k) => !same(k, a)).map((k) => data.accounts.find((x) => same(x, k))).filter((x): x is DirectoryAccount => x !== undefined) ?? [];
          return (
            <div key={keyOf(a)} className="directory-account">
              <span>
                Signed in as <strong>{a.login}</strong>
                {a.displayName === undefined ? null : <> ({a.displayName})</>}
              </span>
              <EmailLine account={a} />
              {others.length === 0 ? null : <span className="directory-meta">Same person as {others.map(nameOf).join(', ')}</span>}
            </div>
          );
        })
      )}
      <Degraded source={source} />
    </li>
  );
}

function LinkForm({ data, onLink }: { data: DirectoryResponse; onLink: (a: Key, b: Key) => Promise<string | undefined> }) {
  const options = data.accounts.filter((a) => a.kind === 'person');
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  const byKey = (k: string) => options.find((o) => keyOf(o) === k);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const a = byKey(first);
    const b = byKey(second);
    if (a === undefined || b === undefined) {
      setProblem('Choose two accounts.');
      return;
    }
    setBusy(true);
    setProblem(undefined);
    const failure = await onLink({ sourceId: a.sourceId, platformUserId: a.platformUserId }, { sourceId: b.sourceId, platformUserId: b.platformUserId });
    setBusy(false);
    if (failure === undefined) {
      setFirst('');
      setSecond('');
    } else setProblem(failure);
  };

  if (options.length < 2) return <p className="directory-hint">Link two accounts once two have been recorded.</p>;
  return (
    <form className="directory-form" onSubmit={(e) => void submit(e)} aria-label="Link two accounts">
      <label className="directory-field">
        <span>First account</span>
        <select value={first} onChange={(e) => setFirst(e.target.value)}>
          <option value="">Choose an account</option>
          {options.map((o) => (
            <option key={keyOf(o)} value={keyOf(o)}>
              {nameOf(o)}
            </option>
          ))}
        </select>
      </label>
      <label className="directory-field">
        <span>Second account</span>
        <select value={second} onChange={(e) => setSecond(e.target.value)}>
          <option value="">Choose an account</option>
          {options.map((o) => (
            <option key={keyOf(o)} value={keyOf(o)}>
              {nameOf(o)}
            </option>
          ))}
        </select>
      </label>
      {problem === undefined ? null : (
        <p className="directory-error" role="alert">
          {problem}
        </p>
      )}
      <div className="directory-actions">
        <Button type="submit" variant="primary" loading={busy}>
          {busy ? 'Linking…' : 'Link these accounts'}
        </Button>
      </div>
    </form>
  );
}

/** Tells `listener` which keys the service says to read again; returns the way to stop listening. The composition root passes the browser's live channel. */
export type LiveSubscribe = (listener: (keys: readonly string[]) => void) => () => void;

export interface IdentityPanelProps {
  api: IdentityApi;
  /** Where "read again" comes from. Without it the panel reads once when it opens. Tests and stories pass their own. */
  live?: LiveSubscribe;
}

/**
 * Settings → Identity (F01 US6): who you are on each source, which accounts are the same person, the links the app suggests, and
 * what each credential cannot do. Accounts link by a verified email or by you, never by a name; an unlink is remembered. Nothing
 * here holds a secret.
 */
export function IdentityPanel({ api, live }: IdentityPanelProps) {
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [status, setStatus] = useState('');
  const [problem, setProblem] = useState<string | undefined>();
  const headingId = useId();

  const read = useCallback(() => {
    setLoad({ state: 'loading' });
    api.directory().then(
      (data) => setLoad({ state: 'ready', data }),
      (e: unknown) => setLoad({ state: 'failed', message: messageOf(e, 'The service did not answer.') }),
    );
  }, [api]);
  useEffect(read, [read]);

  // The service says the directory changed (an account appeared, two were linked): read it again in place, with no loading flash.
  useEffect(() => {
    if (live === undefined) return undefined;
    return live((keys) => {
      if (!keys.includes(LIVE_KEY_DIRECTORY)) return;
      api.directory().then(
        (data) => setLoad({ state: 'ready', data }),
        () => undefined, // keep what is shown; the next change or a reopen reads again
      );
    });
  }, [api, live]);

  const ready = load.state === 'ready' ? load.data : undefined;
  const find = (k: Key): DirectoryAccount | undefined => ready?.accounts.find((a) => same(a, k));

  const link = async (a: Key, b: Key): Promise<string | undefined> => {
    try {
      const data = await api.linkAccounts({ a, b });
      setLoad({ state: 'ready', data });
      setProblem(undefined);
      setStatus(`Linked ${find(a)?.login ?? 'the first account'} and ${find(b)?.login ?? 'the second account'}: one person.`);
      return undefined;
    } catch (e) {
      return messageOf(e, 'The service did not answer. Nothing was linked.');
    }
  };

  const unlink = async (a: DirectoryAccount) => {
    try {
      const data = await api.unlinkAccount({ sourceId: a.sourceId, platformUserId: a.platformUserId });
      setLoad({ state: 'ready', data });
      setProblem(undefined);
      setStatus(`Unlinked ${nameOf(a)}. It will not be linked to them again unless you do it.`);
    } catch (e) {
      setProblem(messageOf(e, 'The service did not answer. Nothing was changed.'));
    }
  };

  return (
    <section className="directory-panel" aria-labelledby={headingId}>
      <h2 id={headingId}>Identity</h2>
      <p className="directory-hint">Who you are on each source, and which accounts are the same person. Accounts are linked by a verified email or by you, never by a display name.</p>
      <p className="directory-visually-hidden" role="status">
        {status}
      </p>
      {load.state === 'loading' ? (
        <LoadingRows count={2} label="Loading your accounts" />
      ) : load.state === 'failed' ? (
        <ErrorState title="Could not load your accounts" hint={`${load.message} Nothing was changed.`}>
          <Button variant="primary" onClick={read}>
            Try again
          </Button>
        </ErrorState>
      ) : load.data.sources.length === 0 ? (
        <EmptyState title="No source is connected yet" hint="Connect GitHub or Azure DevOps under Sources, and your accounts appear here after the first sync." />
      ) : (
        <>
          {problem === undefined ? null : (
            <p className="directory-error" role="alert">
              {problem}
            </p>
          )}
          <h3>Your accounts</h3>
          <ul className="directory-list" aria-label="Your accounts">
            {load.data.sources.map((s) => (
              <SourceRow key={s.id} source={s} data={load.data} />
            ))}
          </ul>

          <h3>People with more than one account</h3>
          {load.data.people.length === 0 ? (
            <p className="directory-hint">No account is linked to another yet.</p>
          ) : (
            <ul className="directory-list" aria-label="People with more than one account">
              {load.data.people.map((p) => (
                <li key={p.id} className="directory-card" aria-label={p.displayName}>
                  <h4 className="directory-card__name">{p.displayName}</h4>
                  <ul className="directory-accounts">
                    {p.accounts.map((k) => {
                      const a = find(k);
                      return a === undefined ? null : (
                        <li key={keyOf(k)} className="directory-account directory-account--row">
                          <span>
                            {nameOf(a)} {a.isMe ? <Tag tone="info">You</Tag> : null}
                          </span>
                          <Button aria-label={`Unlink ${nameOf(a)}`} onClick={() => void unlink(a)}>
                            Unlink
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                </li>
              ))}
            </ul>
          )}

          <h3>Suggested links</h3>
          {load.data.suggestions.length === 0 ? (
            <p className="directory-hint">No other accounts look like the same person.</p>
          ) : (
            <ul className="directory-list" aria-label="Suggested links">
              {load.data.suggestions.map((s) => {
                const a = find(s.a);
                const b = find(s.b);
                if (a === undefined || b === undefined) return null;
                return (
                  <li key={`${keyOf(s.a)}|${keyOf(s.b)}`} className="directory-card">
                    <p>
                      {nameOf(a)} and {nameOf(b)} share the address {s.email}.
                    </p>
                    <p className="directory-hint">{s.basis === 'verified-email' ? 'Both platforms vouch for it, so they are linked on the next sync.' : 'A platform does not vouch for it, so they stay apart until you say so.'}</p>
                    <div className="directory-actions">
                      <Button aria-label={`Link ${nameOf(a)} and ${nameOf(b)}`} onClick={() => void link(s.a, s.b).then((f) => (f === undefined ? undefined : setProblem(f)))}>
                        Link them
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          <h3>Link two accounts yourself</h3>
          <LinkForm data={load.data} onLink={link} />
        </>
      )}
    </section>
  );
}
