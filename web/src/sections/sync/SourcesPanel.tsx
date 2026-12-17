import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ApiError, type ApiClient, type CredentialView, type ScopeNodeView, type SourceView } from '@prdash/shared';
import { scopeRefFor, showCredential, warningsFor, type Changes, type CredentialWarning } from '../credentials/index.js';
import { EDITION_NAME, NODE_ACCESS_TEXT, OFFERED, PLATFORM_NAME, SOURCE_ACCESS_TEXT, ago, describeTree, type Tone } from './labels.js';
import './sources.css';

/** What the panel needs of the API client: the Sources routes. */
export type SourcesApi = Pick<ApiClient, 'sources' | 'addSource' | 'rediscoverSource' | 'removeSource' | 'setExclusion' | 'credentials'>;

type Load = { state: 'loading' } | { state: 'ready'; sources: SourceView[] } | { state: 'failed'; message: string };

const messageOf = (e: unknown, fallback: string): string => (e instanceof ApiError ? e.message : fallback);

function Tag({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className="sync-tag" data-tone={tone}>
      {children}
    </span>
  );
}

function Button({ variant = 'default', busy = false, ...rest }: { variant?: 'default' | 'primary' | 'danger' | 'ghost'; busy?: boolean; onClick?: () => void; type?: 'button' | 'submit'; children: ReactNode; 'aria-label'?: string }) {
  const { onClick, type = 'button', children } = rest;
  return (
    <button type={type} className={`sync-btn${variant === 'default' ? '' : ` sync-btn--${variant}`}`} aria-busy={busy || undefined} aria-disabled={busy || undefined} aria-label={rest['aria-label']} onClick={busy ? undefined : onClick}>
      {children}
    </button>
  );
}

/** What a node says about itself being left out of sync: nothing when it is read as usual. */
function exclusionText(n: ScopeNodeView): string | undefined {
  const x = n.exclusion;
  if (x.excluded) return x.own || x.by === undefined ? 'Excluded' : `Excluded by ${x.by.name}`;
  return x.own ? 'Included here' : undefined;
}

/**
 * The discovered tree of one source: organisations or projects, with their repositories under them, the access state of each, and
 * a button to leave one out of sync. A repo takes its organisation's choice unless it is set on the repo itself.
 */
function Tree({ nodes, busyKey, onToggle }: { nodes: readonly ScopeNodeView[]; busyKey: string | undefined; onToggle: (n: ScopeNodeView) => void }) {
  const keys = new Set(nodes.map((n) => n.key));
  const top = nodes.filter((n) => n.parent === undefined || !keys.has(n.parent));
  const childrenOf = (key: string) => nodes.filter((n) => n.parent === key);
  const state = (n: ScopeNodeView): ReactNode => {
    const text = n.access === 'ok' ? exclusionText(n) : undefined;
    return text === undefined ? null : <span className="sync-node__state" data-excluded={n.exclusion.excluded || undefined}>{text}</span>;
  };
  const button = (n: ScopeNodeView): ReactNode => {
    // A node the credential cannot read has nothing to leave out.
    if (n.access !== 'ok') return null;
    const out = n.exclusion.excluded;
    return (
      <button
        type="button"
        className="sync-btn sync-btn--ghost sync-node__toggle"
        aria-pressed={out}
        aria-busy={busyKey === n.key || undefined}
        aria-label={`${out ? 'Include' : 'Exclude'} ${n.name}`}
        onClick={() => onToggle(n)}
      >
        {out ? 'Include' : 'Exclude'}
      </button>
    );
  };
  const label = (n: ScopeNodeView): ReactNode => (
    <>
      <span className="sync-node__name">{n.name}</span>
      {n.access === 'ok' ? null : <Tag tone="warning">{NODE_ACCESS_TEXT[n.access]}</Tag>}
      {n.archived ? <Tag>Archived</Tag> : null}
    </>
  );
  return (
    <ul className="sync-tree">
      {top.map((n) => {
        const kids = childrenOf(n.key);
        return (
          <li key={n.key}>
            {kids.length === 0 ? (
              <div className="sync-node">{label(n)}{state(n)}{button(n)}</div>
            ) : (
              <details open>
                <summary className="sync-node">{label(n)}<span className="sync-node__count">{kids.length}</span>{state(n)}</summary>
                <div className="sync-node sync-node--own">{button(n)}</div>
                <ul>
                  {kids.map((r) => (
                    <li key={r.key} className="sync-node">
                      {label(r)}
                      {state(r)}
                      {button(r)}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function SourceCard({ source, now, warnings, onRediscover, onRemove, onExclude }: { source: SourceView; now: number; warnings: readonly CredentialWarning[]; onExclude: (s: SourceView, n: ScopeNodeView) => Promise<string | undefined>; onRediscover: (s: SourceView) => Promise<string | undefined>; onRemove: (s: SourceView) => Promise<string | undefined> }) {
  const [busy, setBusy] = useState<'rediscover' | 'remove' | undefined>();
  const [toggling, setToggling] = useState<string | undefined>();
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  const headingId = useId();
  const access = source.access === 'ok' ? undefined : SOURCE_ACCESS_TEXT[source.access];

  const run = async (kind: 'rediscover' | 'remove', action: (s: SourceView) => Promise<string | undefined>) => {
    setBusy(kind);
    setProblem(undefined);
    const failure = await action(source);
    setBusy(undefined);
    if (failure !== undefined) setProblem(failure);
    else setConfirming(false);
  };

  return (
    <li className="sync-source" aria-labelledby={headingId}>
      <div className="sync-source__head">
        <h3 id={headingId} className="sync-source__name">
          {source.displayName}
        </h3>
        <Tag tone="info">{PLATFORM_NAME[source.platform]}</Tag>
        <span className="sync-source__edition">{EDITION_NAME[source.edition] ?? source.edition}</span>
        {access === undefined ? null : <Tag tone="warning">{access.label}</Tag>}
      </div>
      {access === undefined ? null : <p className="sync-hint">{access.hint}</p>}
      {warnings.length === 0 ? null : (
        <ul className="sync-warnings" aria-label={`Credential warnings for ${source.displayName}`}>
          {warnings.map((w) => (
            <li key={w.text} className="sync-warning" data-tone={w.tone}>
              {w.text}{' '}
              <button type="button" className="sync-link" onClick={() => showCredential(w.credentialId)}>
                Show it in Credentials
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="sync-meta">
        {source.identity === undefined ? 'Signed in: unknown' : `Signed in as ${source.identity.login}${source.identity.kind === 'person' ? '' : ` (${source.identity.kind} account)`}`}
        {source.lastDiscoveredAt === undefined ? ' · Not discovered yet' : ` · Discovered ${ago(source.lastDiscoveredAt, now)}`}
      </p>
      {source.identity?.groupsReadable === false ? (
        <p className="sync-hint">This credential cannot read teams or groups, so reviews requested from a team and team code owners are not recognised as yours.</p>
      ) : null}
      <p className="sync-meta">{source.nodes.length === 0 ? 'Nothing discovered under this source.' : `Found ${describeTree(source)}.`}</p>
      {source.nodes.length === 0 ? null : (
        <Tree
          nodes={source.nodes}
          busyKey={toggling}
          onToggle={(n) => {
            if (toggling !== undefined) return;
            setToggling(n.key);
            setProblem(undefined);
            void onExclude(source, n).then((failure) => {
              setToggling(undefined);
              if (failure !== undefined) setProblem(failure);
            });
          }}
        />
      )}
      {problem === undefined ? null : (
        <p className="sync-error" role="alert">
          {problem}
        </p>
      )}
      {confirming ? (
        <div className="sync-confirm" role="group" aria-label={`Remove ${source.displayName}`}>
          <p>Remove {source.displayName}? Its discovered tree and cached pull requests are deleted from this machine. Nothing changes on {PLATFORM_NAME[source.platform]}.</p>
          <div className="sync-actions">
            <Button variant="danger" busy={busy === 'remove'} onClick={() => void run('remove', onRemove)}>
              {`Remove ${source.displayName} and its cached data`}
            </Button>
            <Button onClick={() => setConfirming(false)}>Keep it</Button>
          </div>
        </div>
      ) : (
        <div className="sync-actions">
          <Button busy={busy === 'rediscover'} onClick={() => void run('rediscover', onRediscover)} aria-label={`Rediscover ${source.displayName}`}>
            {busy === 'rediscover' ? 'Rediscovering…' : 'Rediscover'}
          </Button>
          <Button variant="ghost" onClick={() => setConfirming(true)} aria-label={`Remove ${source.displayName}`}>
            Remove
          </Button>
        </div>
      )}
    </li>
  );
}

function AddForm({ api, changes, panel, onAdded, onCancel }: { api: SourcesApi; changes: Changes | undefined; panel: object; onAdded: (s: SourceView) => void; onCancel: () => void }) {
  const [platform, setPlatform] = useState<SourceView['platform']>('github');
  const [edition, setEdition] = useState('github.com');
  const [url, setUrl] = useState('');
  const [credentialRef, setCredentialRef] = useState('');
  const [references, setReferences] = useState<CredentialView[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  const first = useRef<HTMLSelectElement>(null);
  useEffect(() => first.current?.focus(), []);

  // The references the user has set up (Settings → Credentials), to pick from. A failed read leaves none to pick: the add still says what is missing.
  useEffect(() => {
    let live = true;
    const readReferences = () => void api.credentials().then((r) => live && setReferences(r.credentials), () => undefined);
    readReferences();
    // A credential added or removed above, while this form is open, changes what it can offer.
    const stop = changes?.subscribe(readReferences, panel);
    return () => {
      live = false;
      stop?.();
    };
  }, [api, changes, panel]);

  const needsAddress = edition !== 'github.com';
  const scopeRef = scopeRefFor(platform, edition, needsAddress ? url : 'github.com');
  const matching = references.filter((c) => c.purpose === 'api' && c.scopeRef === scopeRef);
  const choosePlatform = (p: SourceView['platform']) => {
    setPlatform(p);
    setEdition(OFFERED[p][0] ?? '');
    setCredentialRef('');
    setProblem(undefined);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setProblem(undefined);
    try {
      const added = await api.addSource({
        platform,
        edition: edition as never,
        url: needsAddress ? url.trim() : 'github.com',
        ...(credentialRef.trim() === '' ? {} : { credentialRef: credentialRef.trim() }),
      });
      onAdded(added);
    } catch (error) {
      setProblem(messageOf(error, 'The service did not answer. Nothing was added.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="sync-form" onSubmit={(e) => void submit(e)} aria-label="Add a source">
      <label className="sync-field">
        <span>Platform</span>
        <select ref={first} value={platform} onChange={(e) => choosePlatform(e.target.value as SourceView['platform'])}>
          <option value="github">GitHub</option>
          <option value="ado">Azure DevOps</option>
        </select>
      </label>
      <label className="sync-field">
        <span>Edition</span>
        <select value={edition} onChange={(e) => setEdition(e.target.value)}>
          {OFFERED[platform].map((id) => (
            <option key={id} value={id}>
              {EDITION_NAME[id] ?? id}
            </option>
          ))}
        </select>
      </label>
      {needsAddress ? (
        <label className="sync-field sync-field--wide">
          <span>{platform === 'ado' ? 'Organisation address' : 'Host address'}</span>
          <input type="text" inputMode="url" autoComplete="off" spellCheck={false} required value={url} onChange={(e) => setUrl(e.target.value)} placeholder={platform === 'ado' ? 'dev.azure.com/contoso' : edition === 'ghec' ? 'contoso.ghe.com' : 'github.contoso.test'} />
        </label>
      ) : null}
      {matching.length === 0 ? (
        <p className="sync-hint sync-field--wide">No credential is set up for this address yet. Add one under Credentials above, saying where the token is kept, then connect.</p>
      ) : (
        <label className="sync-field sync-field--wide">
          <span>Credential</span>
          <select value={credentialRef} onChange={(e) => setCredentialRef(e.target.value)}>
            <option value="">The one set up for this address</option>
            {matching.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <p className="sync-hint sync-field--wide">Never paste a token here: a credential names where it is kept, in your keychain, a file or a login, and the app reads the token from there.</p>
      {problem === undefined ? null : (
        <p className="sync-error sync-field--wide" role="alert">
          {problem}
        </p>
      )}
      <div className="sync-actions sync-field--wide">
        <Button type="submit" variant="primary" busy={busy}>
          {busy ? 'Connecting…' : 'Connect'}
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

export interface SourcesPanelProps {
  api: SourcesApi;
  /** For "discovered 5 minutes ago". Tests and stories pass a fixed clock. */
  now?: () => number;
  /** Tells the Credentials panel a source was connected or removed, and the add form hears when a credential changes. */
  changes?: Changes;
}

/**
 * Settings → Sources (F01 US1): the connected GitHub and Azure DevOps sources with a platform badge, the add flow, what was
 * discovered under each (organisations or projects, then repositories) and what the credential may do there, rediscover and remove.
 * Nothing here holds a secret: adding names a credential and the service reads the token itself.
 */
export function SourcesPanel({ api, now = Date.now, changes }: SourcesPanelProps) {
  const me = useRef({}).current;
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [adding, setAdding] = useState(false);
  const [credentials, setCredentials] = useState<CredentialView[]>([]);
  const [status, setStatus] = useState('');
  const headingId = useId();
  const addButton = useRef<HTMLButtonElement>(null);

  const read = useCallback(() => {
    setLoad({ state: 'loading' });
    api.sources().then(
      (r) => setLoad({ state: 'ready', sources: r.sources }),
      (e: unknown) => setLoad({ state: 'failed', message: messageOf(e, 'The service did not answer.') }),
    );
  }, [api]);
  useEffect(read, [read]);

  // The credentials kept for these sources, for the warnings on each card (a file others can read, a token near its end). A failed read
  // leaves the cards without warnings; it never hides the sources. A credential added, removed or tested above reads again.
  useEffect(() => {
    let current = true;
    const readCredentials = () => void api.credentials().then((r) => current && setCredentials(r.credentials), () => undefined);
    readCredentials();
    const stop = changes?.subscribe(readCredentials, me);
    return () => {
      current = false;
      stop?.();
    };
  }, [api, changes, me]);

  const replace = (next: SourceView) => setLoad((l) => (l.state === 'ready' ? { state: 'ready', sources: l.sources.some((s) => s.id === next.id) ? l.sources.map((s) => (s.id === next.id ? next : s)) : [...l.sources, next] } : l));

  const rediscover = async (s: SourceView): Promise<string | undefined> => {
    try {
      const next = await api.rediscoverSource({ id: s.id });
      replace(next);
      setStatus(`Rediscovered ${next.displayName}: ${describeTree(next)}.`);
      return undefined;
    } catch (e) {
      return messageOf(e, 'The service did not answer. What was stored is unchanged.');
    }
  };

  const exclude = async (s: SourceView, n: ScopeNodeView): Promise<string | undefined> => {
    const leaving = !n.exclusion.excluded;
    try {
      replace(await api.setExclusion({ id: s.id, key: n.key, excluded: leaving }));
      setStatus(leaving ? `Excluded ${n.name}: sync no longer reads it, and its pull requests leave every view.` : `Included ${n.name}: sync reads it again.`);
      return undefined;
    } catch (e) {
      return messageOf(e, 'The service did not answer. Nothing was changed.');
    }
  };

  const remove = async (s: SourceView): Promise<string | undefined> => {
    try {
      await api.removeSource({ id: s.id });
      setLoad((l) => (l.state === 'ready' ? { state: 'ready', sources: l.sources.filter((x) => x.id !== s.id) } : l));
      setStatus(`Removed ${s.displayName}.`);
      changes?.notify(me);
      requestAnimationFrame(() => addButton.current?.focus());
      return undefined;
    } catch (e) {
      return messageOf(e, 'The service did not answer. Nothing was removed.');
    }
  };

  const added = (s: SourceView) => {
    replace(s);
    setAdding(false);
    setStatus(`Connected ${s.displayName}: ${describeTree(s)}.`);
    changes?.notify(me);
    requestAnimationFrame(() => addButton.current?.focus());
  };

  return (
    <section className="sync-panel" aria-labelledby={headingId}>
      <div className="sync-panel__head">
        <h2 id={headingId}>Sources</h2>
        {adding ? null : (
          <button type="button" ref={addButton} className="sync-btn sync-btn--primary" onClick={() => setAdding(true)}>
            Add a source
          </button>
        )}
      </div>
      <p className="sync-hint">The GitHub and Azure DevOps hosts this app reads. Everything under a source is included unless you exclude it.</p>
      <p className="sync-visually-hidden" role="status">
        {status}
      </p>
      {adding ? <AddForm api={api} changes={changes} panel={me} onAdded={added} onCancel={() => setAdding(false)} /> : null}
      {load.state === 'loading' ? (
        <div role="status" aria-busy="true" className="sync-loading">
          <span className="sync-visually-hidden">Loading sources</span>
          <span aria-hidden="true" />
          <span aria-hidden="true" />
        </div>
      ) : load.state === 'failed' ? (
        <div className="sync-problem" role="alert">
          <p className="sync-problem__title">Could not load your sources</p>
          <p className="sync-hint">{load.message} Nothing was changed.</p>
          <Button variant="primary" onClick={read}>
            Try again
          </Button>
        </div>
      ) : load.sources.length === 0 ? (
        adding ? null : (
          <div className="sync-empty" role="status">
            <p className="sync-empty__title">No source is connected yet</p>
            <p className="sync-hint">Connect GitHub or Azure DevOps to see your pull requests. Add a credential first if you have not.</p>
          </div>
        )
      ) : (
        <ul className="sync-sources" aria-label="Connected sources">
          {load.sources.map((s) => (
            <SourceCard key={s.id} source={s} now={now()} warnings={warningsFor(credentials, s.id, now())} onRediscover={rediscover} onRemove={remove} onExclude={exclude} />
          ))}
        </ul>
      )}
    </section>
  );
}
