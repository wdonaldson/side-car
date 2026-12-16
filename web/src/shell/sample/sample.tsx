import type { ReactNode } from 'react';
import './sample.css';

/** Fictional pull requests for stories and the dev page. No real names, orgs or code. */
export interface SamplePr {
  id: string;
  title: string;
  repo: string;
  author: string;
  age: string;
  state: string;
}

export const SAMPLE_PRS: readonly SamplePr[] = [
  { id: '1', title: 'Add retry with backoff to the billing client', repo: 'contoso/billing', author: 'Avery Park', age: '2h', state: 'Needs review' },
  { id: '2', title: 'Fix export timeout for large Acme tenants', repo: 'acme/exports', author: 'Priya Nair', age: '5h', state: 'Changes requested' },
  { id: '3', title: 'Rename widget factory and update call sites', repo: 'contoso/widgets', author: 'Tomas Weber', age: '1d', state: 'Needs review' },
  { id: '4', title: 'Bump the logging library to the next minor version', repo: 'acme/platform', author: 'Mina Okafor', age: '1d', state: 'Checks running' },
  { id: '5', title: 'Document the release checklist', repo: 'contoso/docs', author: 'Luca Moretti', age: '2d', state: 'Needs review' },
  { id: '6', title: 'Handle empty pages in the pagination helper', repo: 'acme/exports', author: 'Priya Nair', age: '3d', state: 'Approved' },
  { id: '7', title: 'Cache the feature flag lookup per request', repo: 'contoso/billing', author: 'Avery Park', age: '3d', state: 'Needs review' },
  { id: '8', title: 'Replace the hand-rolled date parser', repo: 'acme/platform', author: 'Mina Okafor', age: '4d', state: 'Needs review' },
];

/** Enough rows to overflow every pane at every viewport. */
export const MANY_PRS: readonly SamplePr[] = Array.from({ length: 40 }, (_, i) => {
  const base = SAMPLE_PRS[i % SAMPLE_PRS.length] as SamplePr;
  return { ...base, id: `many-${i}`, title: `${base.title} (${i + 1})` };
});

/** The queue at its stated size (AC-F00-6.2: 500 pull requests), for the render-time check and the harness's `?cards=500`. */
export const QUEUE_500_PRS: readonly SamplePr[] = Array.from({ length: 500 }, (_, i) => {
  const base = SAMPLE_PRS[i % SAMPLE_PRS.length] as SamplePr;
  return { ...base, id: `q500-${i}`, title: `${base.title} (${i + 1})` };
});

export const LONG_PRS: readonly SamplePr[] = [
  {
    id: 'long-1',
    title:
      'Make the reconciliation job tolerate partially written ledger entries when the upstream service restarts in the middle of a batch and the retry window has not yet elapsed',
    repo: 'contoso/a-repository-with-a-very-long-name-that-keeps-going/and-a-nested-path',
    author: 'Maximiliane Oyelaran-Bergström',
    age: '6h',
    state: 'Needs review',
  },
  {
    id: 'long-2',
    title: 'ThisIsOneUnbrokenIdentifierThatHasNoSpacesAtAllAndIsMuchLongerThanAnyPhoneScreenCouldHoldWithoutWrappingIt',
    repo: 'acme/x',
    author: 'Sam',
    age: '1d',
    state: 'Needs review',
  },
];

/** Right-to-left sample text (Arabic and Hebrew) for the RTL stories. */
export const RTL_PRS: readonly SamplePr[] = [
  { id: 'rtl-1', title: 'إضافة إعادة المحاولة إلى عميل الفوترة', repo: 'contoso/billing', author: 'ليلى', age: '2h', state: 'تحتاج مراجعة' },
  { id: 'rtl-2', title: 'תיקון הפסקת זמן בייצוא עבור לקוחות גדולים', repo: 'acme/exports', author: 'נועה', age: '5h', state: 'נדרשים שינויים' },
];

export function PrCard({ pr }: { pr: SamplePr }) {
  return (
    <div className="sample-card">
      <span className="sample-card__title">{pr.title}</span>
      <span className="sample-card__meta">
        <span>{pr.repo}</span>
        <span>{pr.author}</span>
        <span>{pr.age}</span>
        <span className="sample-tag">{pr.state}</span>
      </span>
    </div>
  );
}

export function Panel({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="sample-stack">
      <h2>{title}</h2>
      {children}
    </div>
  );
}

/** A top bar's content: a title and a few controls, all at least 44 px. */
export function SampleTopBar({ extra }: { extra?: ReactNode }) {
  return (
    <>
      <span className="sample-bar-title">Review queue</span>
      <button type="button" className="ui-btn ui-btn--bar">
        Focus
      </button>
      <button type="button" className="ui-btn ui-btn--bar">
        Queue
      </button>
      {extra}
    </>
  );
}
