import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { ApiError, type ApiClient, type CriteriaPreviewPr, type CriteriaPreviewResponse, type CriteriaScope, type CriterionDto } from '@prdash/shared';
import { Button, Tag } from '../../ui/index.js';

/** What the preview needs of the API client. */
export type CriteriaPreviewApi = Pick<ApiClient, 'criteriaPreview'>;

type Answer = Extract<CriteriaPreviewResponse, { ok: true }>;
type Shown = { kind: 'ok'; answer: Answer } | { kind: 'invalid'; issues: Extract<CriteriaPreviewResponse, { ok: false }>['issues'] };

const WORD = { true: 'yes', false: 'no', unknown: 'unknown' } as const;
const TONE = { true: 'success', false: 'neutral', unknown: 'warning' } as const;
const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

/** What a draft says of a PR, and what the criterion in force said, in words. */
const sayChange = (p: CriteriaPreviewPr): string => `Now ${WORD[p.now]}${p.before === 'none' ? ', new criterion' : `, was ${WORD[p.before]}`}`;

function Pr({ pr }: { pr: CriteriaPreviewPr }) {
  return (
    <li className="crit-pr">
      <div className="crit-pr__head">
        <strong className="crit-pr__id">
          {pr.repo}#{pr.number}
        </strong>
        <span className="crit-pr__title">{pr.title}</span>
        <Tag tone={TONE[pr.now]}>{sayChange(pr)}</Tag>
      </div>
      <details className="crit-pr__why">
        <summary>{`Why, for ${pr.repo}#${pr.number}`}</summary>
        <ol className="crit-trace">
          {pr.trace.map((l, i) => (
            <li key={`${String(i)}:${l.text}`} className="crit-trace__line" data-result={l.result} style={{ '--depth': l.depth } as CSSProperties}>
              <span className="crit-trace__result">{WORD[l.result]}</span> <span>{l.text}</span>
              {l.floor === undefined ? null : <Tag tone="info">{`Floor ${l.floor}`}</Tag>}
            </li>
          ))}
        </ol>
      </details>
    </li>
  );
}

function Group({ title, prs, total }: { title: string; prs: readonly CriteriaPreviewPr[]; total: number }) {
  if (total === 0) return null;
  return (
    <section aria-label={title} className="crit-preview__group">
      <h5 className="crit-preview__sub">
        {title}: {total}
      </h5>
      <ul className="crit-preview__list">
        {prs.map((p) => (
          <Pr key={p.prKey} pr={p} />
        ))}
      </ul>
      {prs.length < total ? <p className="crit-hint">{`Showing the ${String(prs.length)} best ranked of ${String(total)}.`}</p> : null}
    </section>
  );
}

/**
 * The live preview beside the editor (F17 T026, AC-F17-2.2): the draft judged over the PRs in the queue as the conditions change,
 * before anything is saved. It asks the service after a short pause (the last answer stays on screen, marked out of date, while the next
 * loads) and says who would join, who would leave and how many the draft could not judge: an unknown fact leaves a PR out and says so,
 * it is never counted as a miss. Each PR opens its own trace. It writes nothing.
 */
export function Preview({ api, draft, changed, wait = 350, scope }: { api: CriteriaPreviewApi; draft: CriterionDto | undefined; changed: boolean; wait?: number; scope?: CriteriaScope | undefined }) {
  const [shown, setShown] = useState<Shown | undefined>(undefined);
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle');
  const [message, setMessage] = useState('');
  const [again, setAgain] = useState(0);
  const seq = useRef(0);
  // What the answer depends on: the condition, the parameters and the kind. A rename or a new description does not change who matches.
  const key = draft === undefined ? undefined : JSON.stringify([draft.kind, draft.when, draft.params ?? null, draft.then ?? null, draft.enabled, scope?.level ?? null, scope?.key ?? null]);
  const forKey = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!changed) {
      // Back to what is saved: nothing to preview, and an answer still in flight is no longer wanted.
      seq.current += 1;
      setShown(undefined);
      setState('idle');
      return undefined;
    }
    if (draft === undefined || key === undefined) return undefined;
    const mine = ++seq.current;
    setState('loading');
    const timer = setTimeout(() => {
      api.criteriaPreview({ criterion: draft, ...(scope === undefined || scope.level === 'global' ? {} : { scope }) }).then(
        (answer) => {
          if (mine !== seq.current) return;
          forKey.current = key;
          setShown(answer.ok ? { kind: 'ok', answer } : { kind: 'invalid', issues: answer.issues });
          setState('idle');
        },
        (e: unknown) => {
          if (mine !== seq.current) return;
          setMessage(e instanceof ApiError ? e.message : 'The service did not answer.');
          setState('failed');
        },
      );
    }, wait);
    return () => clearTimeout(timer);
    // The draft is read when the timer fires; the key says when it is a different question.
  }, [key, changed, again, wait, api]);

  const stale = shown !== undefined && (state === 'loading' || draft === undefined || forKey.current !== key);
  const a = shown?.kind === 'ok' ? shown.answer : undefined;

  return (
    <section className="crit-preview" aria-label="Preview" aria-busy={state === 'loading'}>
      <h4 className="crit-editor__sub">Preview</h4>
      <p className="crit-hint">Who would be in this, judged over the PRs in your queue now, before you save.</p>
      <div aria-live="polite" className="crit-preview__status">
        {!changed ? <p className="crit-hint">Change a condition to see who would join or leave.</p> : null}
        {changed && draft === undefined ? <p className="crit-note" data-tone="quiet">Fill in every value to see the preview.</p> : null}
        {state === 'loading' ? <p className="crit-hint">Updating the preview…</p> : null}
        {state === 'idle' && stale && draft !== undefined && changed ? <p className="crit-hint">This is out of date.</p> : null}
      </div>
      {state === 'failed' ? (
        <div className="crit-note" data-tone="problem" role="alert">
          <p>{`The preview could not be read. ${message}`}</p>
          <Button onClick={() => setAgain((n) => n + 1)}>Try again</Button>
        </div>
      ) : null}
      {shown?.kind === 'invalid' ? (
        <div className="crit-note" data-tone="problem" role="status">
          <p>The preview waits until the criterion is valid.</p>
          <ul>
            {shown.issues.map((i) => (
              <li key={`${i.path}:${i.message}`}>{i.message}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {a !== undefined ? (
        <div className="crit-preview__body" data-stale={stale ? true : undefined}>
          <p className="crit-preview__summary" role="status">
            {a.considered === 0
              ? 'There are no open PRs in your queue to judge.'
              : `Matches ${String(a.matching)} of ${plural(a.considered, 'PR', 'PRs')}${a.was === a.matching ? ' (no change)' : `, it was ${String(a.was)}`}. ${plural(a.joined, 'PR would', 'PRs would')} join and ${plural(a.left, 'PR would', 'PRs would')} leave.`}
          </p>
          {a.unknown > 0 ? (
            <p className="crit-note" data-tone="quiet">
              {plural(a.unknown, 'PR', 'PRs')} could not be judged, because a fact is unknown for {a.unknown === 1 ? 'it' : 'them'}. {a.unknown === 1 ? 'It is' : 'They are'} left out, not counted as a miss.
            </p>
          ) : null}
          <Group title="Would join" prs={a.joins} total={a.joined} />
          <Group title="Would leave" prs={a.leaves} total={a.left} />
          {a.joined === 0 && a.left === 0 && a.considered > 0 ? <p className="crit-hint">Nobody would join or leave.</p> : null}
        </div>
      ) : null}
    </section>
  );
}
