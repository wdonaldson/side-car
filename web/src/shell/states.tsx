import type { ReactNode } from 'react';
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
