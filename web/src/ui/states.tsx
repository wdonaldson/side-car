import type { ReactNode } from 'react';
import { Icon } from './Icon.js';
import { useSessionLost } from './session.js';
import './ui.css';

/** Placeholder rows for a list that is loading. The container carries `aria-busy`; this adds the spoken label. */
export function LoadingRows({ count = 3, label = 'Loading' }: { count?: number; label?: string }) {
  return (
    <div role="status" aria-busy="true" className="ui-loading-rows">
      <span className="ui-visually-hidden">{label}</span>
      {Array.from({ length: count }, (_, i) => (
        <div className="ui-skeleton" aria-hidden="true" key={i}>
          <span />
          <span />
        </div>
      ))}
    </div>
  );
}

/** An empty list or panel: says what is empty and, through `children`, offers a way out. */
export function EmptyState({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return (
    <div className="ui-empty" role="status">
      <p className="ui-empty__title">{title}</p>
      {hint === undefined ? null : <p className="ui-empty__hint">{hint}</p>}
      {children}
    </div>
  );
}

export type ErrorTone = 'error' | 'warning';

export interface ErrorStateProps {
  /** What went wrong, in the user's words. */
  title: string;
  /** What it means and what happens next. Never a stack trace or a secret. */
  hint?: string;
  /** `warning` for a problem that leaves some data usable (offline, rate limited, partial). Default `error`. */
  tone?: ErrorTone;
  /** Buttons that fix it: Retry, Reconnect, Open settings. */
  children?: ReactNode;
}

/** A panel or list that could not load. It is announced at once (`role="alert"`) and always offers a way forward, except when the whole page is signed out. */
export function ErrorState({ title, hint, tone = 'error', children }: ErrorStateProps) {
  // Once the session is lost the app says so once, at the top (AC-F18-8.14); a panel's own error and its Try again would stack on it and cannot help.
  if (useSessionLost()) return null;
  return (
    <div className="ui-error" role="alert" data-tone={tone}>
      <Icon name={tone === 'error' ? 'error' : 'alert'} />
      <p className="ui-error__title">{title}</p>
      {hint === undefined ? null : <p className="ui-error__hint">{hint}</p>}
      {children === undefined ? null : <div className="ui-error__actions">{children}</div>}
    </div>
  );
}
