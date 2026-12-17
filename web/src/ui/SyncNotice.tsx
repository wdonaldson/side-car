import { Button } from './Button.js';
import { Icon, type IconName } from './Icon.js';
import './ui.css';

export type SyncNoticeKind = 'syncing' | 'failed' | 'rate-limited' | 'expired' | 'offline' | 'partial';

export interface SyncNoticeProps {
  kind: SyncNoticeKind;
  /** Which connection: "GitHub (contoso)". */
  source?: string;
  /** How old the cached list is, as words: "14 minutes ago". */
  cachedAgo?: string;
  /** What a partial sync did not get: "3 repositories of Azure DevOps (acme)". */
  missing?: string;
  /** When syncing resumes after a rate limit: "in 8 minutes". */
  retryIn?: string;
  /** Sync again; the button shows only when this is given. */
  onRetry?: () => void;
  /** Sign in again after a credential expired. */
  onReconnect?: () => void;
}

interface Words {
  tone: 'info' | 'warning' | 'error';
  icon: IconName;
  title: string;
  hint: string;
  action?: 'retry' | 'reconnect';
  label?: string;
}

function words({ kind, source = 'your sources', cachedAgo, missing = 'some pull requests', retryIn }: SyncNoticeProps): Words {
  switch (kind) {
    case 'syncing':
      return { tone: 'info', icon: 'spinner', title: `Syncing ${source}`, hint: 'The pull requests already here stay readable while this runs.' };
    case 'failed':
      return { tone: 'error', icon: 'error', title: `Could not sync ${source}`, hint: 'What is cached stays readable and nothing was changed.', action: 'retry', label: 'Try again' };
    case 'rate-limited':
      return { tone: 'warning', icon: 'alert', title: `${source} is limiting requests`, hint: `Syncing resumes ${retryIn ?? 'shortly'}. What is cached stays readable.` };
    case 'expired':
      return { tone: 'error', icon: 'error', title: `Your ${source} sign-in has expired`, hint: 'Reconnect to sync again. What is cached stays readable. Nothing is posted until you do.', action: 'reconnect', label: 'Reconnect' };
    case 'offline':
      return { tone: 'warning', icon: 'alert', title: 'You are offline', hint: `Showing the list as cached ${cachedAgo ?? 'earlier'}. Actions that post to a platform are paused until you are back.`, action: 'retry', label: 'Check again' };
    case 'partial':
      return { tone: 'warning', icon: 'alert', title: 'Partly synced', hint: `${missing} could not be read yet, so it is missing here. The rest is cached and stays readable.`, action: 'retry', label: 'Sync again' };
  }
}

/**
 * A banner above a list or panel that says what the sync is doing, what is missing and what to do (AC-F18-3.3,
 * AC-F18-3.8). It sits beside the list, never in place of it: what is cached stays readable. A problem that needs
 * the user (failed, expired) is announced at once; the rest is announced politely. F01 maps its sync state onto `kind`.
 */
export function SyncNotice(props: SyncNoticeProps) {
  const w = words(props);
  const handler = w.action === 'retry' ? props.onRetry : w.action === 'reconnect' ? props.onReconnect : undefined;
  return (
    <div className="ui-notice" data-tone={w.tone} data-kind={props.kind} role={w.tone === 'error' ? 'alert' : 'status'}>
      <span className={props.kind === 'syncing' ? 'ui-spin' : undefined}>
        <Icon name={w.icon} />
      </span>
      <div className="ui-notice__text">
        <p className="ui-notice__title">{w.title}</p>
        <p className="ui-notice__hint">{w.hint}</p>
      </div>
      {handler === undefined || w.label === undefined ? null : <Button onClick={handler}>{w.label}</Button>}
    </div>
  );
}
