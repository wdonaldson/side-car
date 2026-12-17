import type { CredentialView, SourceView, TestSourceResponse } from '@prdash/shared';
import { Button, Tag } from '../../ui/index.js';
import { credentialElementId, fileNameOf, HOLDER_NAME, KIND_NAME, PURPOSE_NAME, RESULT_ACTION, RESULT_TEXT, ago, expiryText, inLocalTime } from './labels.js';

export interface CredentialRowProps {
  credential: CredentialView;
  /** The source this credential is kept for, when it has been added. Test needs one: it signs in to that source. */
  source: SourceView | undefined;
  now: number;
  testing: boolean;
  /** What the last Test said, until the list is read again. */
  tested: TestSourceResponse | { problem: string } | undefined;
  onTest: () => void;
  onRemove: () => void;
}

/** One credential reference: where its token is kept, whose account it is, what the last test said, when it expires, and Test and Remove. */
export function CredentialRow({ credential: c, source, now, testing, tested, onTest, onRemove }: CredentialRowProps) {
  const s = c.status;
  const result = s?.lastResult === undefined ? undefined : RESULT_TEXT[s.lastResult];
  const expires = s?.expiresAt ?? c.expiresAt; // the platform's date wins over the recorded one (expiry.ts)
  const expiry = expires === undefined ? undefined : expiryText(expires, now);
  return (
    <li className="cred-row" aria-label={c.name} id={credentialElementId(c.id)} tabIndex={-1}>
      <div className="cred-row__head">
        <h3 className="cred-row__name">{c.name}</h3>
        <Tag>{PURPOSE_NAME[c.purpose]}</Tag>
        <Tag>{KIND_NAME[c.kind]}</Tag>
        {result === undefined ? <Tag>Not tested yet</Tag> : <Tag tone={result.tone}>{result.text}</Tag>}
      </div>
      <dl className="cred-facts">
        <div>
          <dt>For</dt>
          <dd>{source?.displayName ?? c.scopeRef.replace(/^(gh|ado):/, '')}</dd>
        </div>
        {c.kind === 'ssh-agent' ? null : (
          <div>
            <dt>Kept in</dt>
            <dd className="cred-locator">{c.kind === 'api-token' ? 'the token of the API credential for this source' : c.locator}</dd>
          </div>
        )}
        <div>
          <dt>Account</dt>
          <dd>{HOLDER_NAME[c.holder]}{s?.identityLogin === undefined ? '' : `, signed in as ${s.identityLogin}`}</dd>
        </div>
        {expiry === undefined ? null : (
          <div>
            <dt>Expires</dt>
            <dd data-tone={expiry.tone === 'neutral' ? undefined : expiry.tone}>{expiry.text}</dd>
          </div>
        )}
        {s?.scopes === undefined ? null : (
          <div>
            <dt>May do</dt>
            <dd>{s.scopes.length === 0 ? 'Nothing beyond public data' : s.scopes.join(', ')}</dd>
          </div>
        )}
      </dl>
      {s?.permsWarning === undefined ? null : (
        <p className="cred-warning" role="note">
          {s.permsWarning === 'world-readable' ? 'Anyone on this computer can read this file' : 'Others in your group can read this file'}
          {s.permsMode === undefined ? '' : ` (mode ${s.permsMode})`}. Make it readable by you only: <code>chmod 600 {fileNameOf(c.locator)}</code>.
        </p>
      )}
      {s?.lastTestAt === undefined ? null : (
        <p className="cred-meta">
          Last tested {ago(s.lastTestAt, now)}{s.lastResultDetail === undefined || s.lastResult === 'ok' ? '' : `: ${s.lastResultDetail}`}
          {s.lastResult === undefined || RESULT_ACTION[s.lastResult] === undefined || tested !== undefined ? null : ` ${RESULT_ACTION[s.lastResult]}`}
        </p>
      )}
      {tested === undefined ? null : 'problem' in tested ? (
        <p className="cred-error" role="alert">
          {tested.problem}
        </p>
      ) : (
        <ul className="cred-checks" aria-label={`Test of ${c.name}`}>
          {tested.checks.map((k) => (
            <li key={k.id} data-ok={k.skipped === true ? 'skipped' : k.ok}>
              <span className="cred-checks__mark" aria-hidden="true">{k.skipped === true ? '–' : k.ok ? '✓' : '✗'}</span>
              <span>
                <span className="cred-visually-hidden">{k.skipped === true ? 'Not tested: ' : k.ok ? 'Passed: ' : 'Failed: '}</span>
                {k.skipped === true ? <strong className="cred-checks__skipped">Not tested. </strong> : null}
                {inLocalTime(k.phrase, tested.retryAt)}
                {k.action === undefined ? null : <span className="cred-checks__action"> {k.action}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="cred-actions">
        {source === undefined ? (
          <span className="cred-hint">Not used yet: add this source in Sources, then Test it.</span>
        ) : (
          <Button loading={testing} onClick={onTest} aria-label={`Test ${c.name}`}>
            {testing ? 'Testing…' : 'Test'}
          </Button>
        )}
        <Button variant="danger" onClick={onRemove} aria-label={`Remove ${c.name}`}>
          Remove
        </Button>
      </div>
    </li>
  );
}
