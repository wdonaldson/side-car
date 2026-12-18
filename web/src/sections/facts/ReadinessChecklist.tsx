import type { QueueReadiness, QueueReadinessLine } from '@prdash/shared';
import { Icon } from '../../ui/index.js';
import { CHECK_WORD, LINE_LABEL, REVIEWER_WORD, STATE_ICON, STATE_WORD, causeText, clip, groupChecks, orderedLines, summaryOf } from './readiness-labels.js';
import './readiness.css';

export interface ReadinessChecklistProps {
  /** The server's answer for the PR. Absent: the server has none, which is "not known", not "ready" (FR-017). */
  readiness: QueueReadiness | undefined;
  /** Open at first. Collapsed by default: the header already says the word and the first blocker (FR-001). */
  defaultOpen?: boolean;
}

type CheckRow = NonNullable<QueueReadinessLine['checks']>[number];

function Name({ text }: { text: string }) {
  return (
    <span className="readiness__name" title={text.length > clip(text).length ? text : undefined}>
      {clip(text)}
    </span>
  );
}

function CheckGroup({ title, checks, note }: { title: string; checks: CheckRow[]; note?: string }) {
  if (checks.length === 0) return null;
  return (
    <div className="readiness__group" role="group" aria-label={title}>
      <p className="readiness__group-title">{title}</p>
      <ul className="readiness__sub">
        {checks.map((c, i) => (
          <li key={`${c.name}-${String(i)}`}>
            <Name text={c.name} /> <span className="readiness__state-word">{CHECK_WORD[c.state]}</span>
            {note === undefined ? null : <span className="readiness__muted"> ({note})</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Detail({ line }: { line: QueueReadinessLine }) {
  if (line.id === 'checks' && line.checks !== undefined && line.checks.length > 0) {
    const g = groupChecks(line.checks);
    return (
      <>
        <CheckGroup title="Required" checks={g.required} />
        <CheckGroup title="Optional (does not change the result)" checks={g.optional} />
        <CheckGroup title="Required status not known" checks={g.notKnown} note="required status not known" />
      </>
    );
  }
  if (line.id === 'approvals' && line.reviewers !== undefined && line.reviewers.length > 0) {
    return (
      <ul className="readiness__sub" aria-label="Required reviewers">
        {line.reviewers.map((r, i) => (
          <li key={`${r.name}-${String(i)}`}>
            <Name text={r.name} /> <span className="readiness__muted">({r.kind})</span> <span className="readiness__state-word">{REVIEWER_WORD[r.state]}</span>
          </li>
        ))}
      </ul>
    );
  }
  return null;
}

function Line({ line }: { line: QueueReadinessLine }) {
  const cause = line.state === 'unknown' ? causeText(line.cause) : undefined;
  return (
    <li className="readiness__line" data-state={line.state}>
      <span className="readiness__head">
        <Icon name={STATE_ICON[line.state]} />
        <span className="readiness__label">{LINE_LABEL[line.id]}</span>
        <span className="readiness__state-word">{STATE_WORD[line.state]}</span>
      </span>
      <span className="readiness__text">
        {line.text}
        {cause === undefined ? null : <span className="readiness__muted"> ({cause})</span>}
        {line.gates || line.state === 'met' ? null : <span className="readiness__muted"> (the platform does not require this)</span>}
      </span>
      <Detail line={line} />
    </li>
  );
}

/**
 * Merge readiness (F05 T009, AC-F05-1.1, FR-001 to FR-006, FR-017): the server's `readiness` of a PR as a collapsed section whose header
 * is one word and the first thing in the way, then the lines in order. It decides nothing: an unknown line says so, with its cause.
 */
export function ReadinessChecklist({ readiness, defaultOpen = false }: ReadinessChecklistProps) {
  const s = summaryOf(readiness);
  const lines = readiness === undefined ? [] : orderedLines(readiness);
  return (
    <details className="readiness" data-state={s.word.replace(' ', '-')} open={defaultOpen || undefined}>
      <summary className="readiness__summary">
        <Icon name="chevron-right" />
        <span className="readiness__title">Merge readiness</span>
        <span className="readiness__verdict">{s.word}</span>
        {s.detail === undefined ? null : <span className="readiness__first">{s.detail}</span>}
      </summary>
      {readiness === undefined ? (
        <p className="readiness__text">Merge readiness is not known: the server has not given it for this PR.</p>
      ) : (
        <ul className="readiness__lines">
          {lines.map((l) => (
            <Line key={l.id} line={l} />
          ))}
        </ul>
      )}
    </details>
  );
}
