import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ApiError, LIVE_KEY_CREDENTIALS, type ApiClient, type CredentialView, type SourceView, type TestSourceResponse } from '@prdash/shared';
import { Button, ConfirmDialog, EmptyState, ErrorState, LoadingRows } from '../../ui/index.js';
import { AddCredential } from './AddCredential.js';
import type { Changes } from './changes.js';
import { CredentialRow } from './CredentialRow.js';
import './credentials.css';

/** What the panel needs of the API client: the credential routes, the sources it can be kept for, and Test. */
export type CredentialsApi = Pick<ApiClient, 'credentials' | 'createCredential' | 'removeCredential' | 'sources' | 'testSource'>;

type Load = { state: 'loading' } | { state: 'ready'; credentials: CredentialView[]; sources: SourceView[] } | { state: 'failed'; message: string };

const messageOf = (e: unknown, fallback: string): string => (e instanceof ApiError ? e.message : fallback);

/** Tells `listener` which keys the service says to read again; returns the way to stop listening. The composition root passes the browser's live channel. */
export type LiveSubscribe = (listener: (keys: readonly string[]) => void) => () => void;

export interface CredentialsPanelProps {
  api: CredentialsApi;
  /** The service's word that a credential's status changed (a result, a warning, an expiry): read the list again, in place. */
  live?: LiveSubscribe;
  now?: () => number;
  /** Tells the Sources panel a credential was added or removed, and hears when a source was connected or removed. */
  changes?: Changes;
}

/**
 * Settings → Credentials (F12 US1 and US2): where each token is kept, never the token. Add a reference, Test it (who it signs in
 * as, what it may do, when it expires, whether git can read a repository) and remove it. Nothing here holds, shows or accepts a secret.
 */
export function CredentialsPanel({ api, now = Date.now, changes, live }: CredentialsPanelProps) {
  const me = useRef({}).current;
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [adding, setAdding] = useState(false);
  const [testing, setTesting] = useState<string | undefined>();
  const [tested, setTested] = useState<Record<string, TestSourceResponse | { problem: string }>>({});
  const [removing, setRemoving] = useState<CredentialView | undefined>();
  const [removeBusy, setRemoveBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [problem, setProblem] = useState<string | undefined>();
  const headingId = useId();

  const read = useCallback(async () => {
    try {
      const [creds, srcs] = await Promise.all([api.credentials(), api.sources()]);
      setLoad({ state: 'ready', credentials: creds.credentials, sources: srcs.sources });
    } catch (e) {
      setLoad({ state: 'failed', message: messageOf(e, 'The service did not answer.') });
    }
  }, [api]);
  useEffect(() => {
    void read();
  }, [read]);
  // A source connected or removed in Sources changes which credentials can be tested.
  useEffect(() => changes?.subscribe(() => void read(), me), [changes, read, me]);
  // The service says a credential's status changed (the worker recorded a result, a warning appeared): read again in place. A read
  // that fails keeps what is shown; the next change or a reopen reads again.
  useEffect(() => {
    if (live === undefined) return undefined;
    return live((keys) => {
      if (!keys.includes(LIVE_KEY_CREDENTIALS)) return;
      Promise.all([api.credentials(), api.sources()]).then(
        ([creds, srcs]) => setLoad({ state: 'ready', credentials: creds.credentials, sources: srcs.sources }),
        () => undefined,
      );
    });
  }, [api, live]);

  const test = async (c: CredentialView) => {
    setTesting(c.id);
    setProblem(undefined);
    try {
      const result = await api.testSource({ id: c.scopeRef });
      setTested((t) => ({ ...t, [c.id]: result }));
      setStatus(result.result === 'ok' ? `${c.name} works.` : `Test of ${c.name} is done: see the checks.`);
      await read();
    } catch (e) {
      setTested((t) => ({ ...t, [c.id]: { problem: messageOf(e, 'The service did not answer. Nothing was tested.') } }));
    } finally {
      setTesting(undefined);
    }
  };

  const remove = async () => {
    if (removing === undefined) return;
    setRemoveBusy(true);
    try {
      await api.removeCredential({ id: removing.id });
      setStatus(`Removed ${removing.name}. The token itself was not touched.`);
      setRemoving(undefined);
      changes?.notify(me);
      await read();
    } catch (e) {
      setProblem(messageOf(e, 'The service did not answer. Nothing was removed.'));
      setRemoving(undefined);
    } finally {
      setRemoveBusy(false);
    }
  };

  const ready = load.state === 'ready' ? load : undefined;
  return (
    <section className="cred-panel" aria-labelledby={headingId}>
      <div className="cred-panel__head">
        <h2 id={headingId}>Credentials</h2>
        {ready === undefined || adding ? null : (
          <Button variant="primary" onClick={() => setAdding(true)}>
            Add a credential
          </Button>
        )}
      </div>
      <p className="cred-hint">A credential here is a reference: where a token is kept (a file, a keychain item, a command-line login). The app reads it from there when it needs it, and never stores, shows or logs the token.</p>
      <p className="cred-visually-hidden" role="status" aria-live="polite">{status}</p>
      {problem === undefined ? null : (
        <p className="cred-error" role="alert">
          {problem}
        </p>
      )}

      {load.state === 'loading' ? <LoadingRows label="Loading credentials" /> : null}
      {load.state === 'failed' ? (
        <ErrorState title="The credentials could not be read." hint={load.message}>
          <Button onClick={() => void read()}>Try again</Button>
        </ErrorState>
      ) : null}

      {ready !== undefined && adding ? (
        <AddCredential
          sources={ready.sources}
          credentials={ready.credentials}
          create={(body) => api.createCredential(body)}
          onAdded={(c) => {
            setAdding(false);
            setStatus(`Added ${c.name}.`);
            changes?.notify(me);
            void read();
          }}
          onCancel={() => setAdding(false)}
        />
      ) : null}

      {ready !== undefined && ready.credentials.length === 0 && !adding ? (
        <EmptyState title="No credential is set up yet" hint="Add one for GitHub or Azure DevOps, then connect the source in Sources." />
      ) : null}
      {ready !== undefined && ready.credentials.length > 0 ? (
        <ul className="cred-list" aria-label="Credentials">
          {ready.credentials.map((c) => (
            <CredentialRow
              key={c.id}
              credential={c}
              source={ready.sources.find((s) => s.id === c.scopeRef)}
              now={now()}
              testing={testing === c.id}
              tested={tested[c.id]}
              onTest={() => void test(c)}
              onRemove={() => setRemoving(c)}
            />
          ))}
        </ul>
      ) : null}

      <ConfirmDialog open={removing !== undefined} title={`Remove ${removing?.name ?? 'this credential'}?`} confirmLabel={`Remove ${removing?.name ?? 'credential'}`} tone="danger" busy={removeBusy} onConfirm={() => void remove()} onCancel={() => setRemoving(undefined)}>
        This forgets where the token is kept. The token itself, in its file, keychain or login, is not touched. {removing?.purpose === 'api' ? 'A git credential that borrows this token is removed with it.' : ''}
      </ConfirmDialog>
    </section>
  );
}
