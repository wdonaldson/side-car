import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ApiError, LIVE_KEY_CRITERIA, type ApiClient, type CriteriaFactsResponse, type CriteriaIssue, type CriteriaItem, type CriterionDetailResponse, type CriterionDto } from '@prdash/shared';
import { Button, ConfirmDialog, ErrorState, LoadingRows, Tag } from '../../ui/index.js';
import { Conditions, IssueList, type ConditionsContext } from './Conditions.js';
import { History, type CriteriaHistoryApi } from './History.js';
import { Params } from './Params.js';
import { Preview, type CriteriaPreviewApi } from './Preview.js';
import { ReasonButton } from './ReasonButton.js';
import { GLOBAL_SCOPE, isGlobal, sameScope, scopeWords, type Scope } from './scope.js';
import { Field } from './ValueInput.js';
import { allPaths, getAt, kindOf, ownerOf, paramUses, paramsOf, pathKey, setAt, sameCriterion, toWire, unfilled, type ParamDef, type Path } from './editor-model.js';

/** What the editor needs of the API client. */
export type CriteriaEditorApi = Pick<ApiClient, 'criterion' | 'criteriaFacts' | 'saveCriterion' | 'resetCriterion'> & CriteriaPreviewApi & CriteriaHistoryApi;
/** Tells the listener which keys the service says to read again; returns the way to stop listening (the shell's live channel). */
export type EditorLive = (listener: (keys: readonly string[]) => void) => () => void;

const LOCKED_REASON = 'This is a platform view: it is listed so you can ask why a PR is in it, and it cannot be changed.';

type Loaded = { item: CriteriaItem; latest: number; facts: CriteriaFactsResponse };
type Load = { state: 'loading' } | { state: 'ready'; loaded: Loaded } | { state: 'failed'; message: string; missing: boolean };
type Outcome =
  | { kind: 'saved'; version: number }
  | { kind: 'refused'; issues: CriteriaIssue[] }
  | { kind: 'stale'; latest: number }
  | { kind: 'message'; text: string };

const messageOf = (e: unknown): string => (e instanceof ApiError ? e.message : 'The service did not answer.');

/**
 * The criteria editor (F17 T020, AC-F17-1.1): one criterion opened from the list or from a link in the queue's view header. The
 * conditions are a form over the fact catalogue (fact, operator, a value of the type the operator takes); Save writes the next
 * version at Global and names the version it started from, so a second window's save is refused with the newer version shown,
 * never overwritten. A refusal lists each reason where it applies and names the floor that decided it. A platform view opens read only.
 */
export function Editor({ api, id, floors, live, onClose, previewWait, scope = GLOBAL_SCOPE }: { api: CriteriaEditorApi; id: string; floors: readonly { id: string; text: string }[]; live?: EditorLive | undefined; onClose: () => void; previewWait?: number; scope?: Scope }) {
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [base, setBase] = useState<CriterionDto | undefined>();
  const [draft, setDraft] = useState<CriterionDto | undefined>();
  const [latest, setLatest] = useState(0);
  const [outcome, setOutcome] = useState<Outcome | undefined>();
  const [newer, setNewer] = useState<number | undefined>();
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const busy = useRef(false);
  const dirtyRef = useRef(false);
  const latestRef = useRef(0);

  const read = useCallback(
    () => Promise.all([api.criterion({ id, level: scope.level, key: scope.key }), api.criteriaFacts()]),
    [api, id, scope.level, scope.key],
  );

  // First read, and again on "Try again".
  useEffect(() => {
    let current = true;
    setLoad({ state: 'loading' });
    read().then(
      ([detail, facts]: [CriterionDetailResponse, CriteriaFactsResponse]) => {
        if (!current) return;
        setLoad({ state: 'ready', loaded: { item: detail.item, latest: detail.latestVersion, facts } });
        setBase(detail.item.criterion);
        setDraft(detail.item.criterion);
        setLatest(detail.latestVersion);
        latestRef.current = detail.latestVersion;
        setOutcome(detail.item.issues.length > 0 ? { kind: 'refused', issues: detail.item.issues } : undefined);
        setNewer(undefined);
      },
      (e: unknown) => current && setLoad({ state: 'failed', message: messageOf(e), missing: e instanceof ApiError && e.status === 404 }),
    );
    return () => {
      current = false;
    };
  }, [read, attempt]);

  const ready = load.state === 'ready';
  useEffect(() => {
    if (ready) title.current?.focus();
  }, [ready]);

  const dirty = base !== undefined && draft !== undefined && !sameCriterion(base, draft);
  dirtyRef.current = dirty;

  // A change made elsewhere: an untouched form takes it; a form with edits is told, and the next Save names what it started from.
  useEffect(() => {
    if (live === undefined || !ready) return undefined;
    return live((keys) => {
      if (!keys.includes(LIVE_KEY_CRITERIA) || busy.current) return;
      void read().then(
        ([detail]) => {
          if (detail.latestVersion === latestRef.current) return;
          if (!dirtyRef.current) {
            setBase(detail.item.criterion);
            setDraft(detail.item.criterion);
            setLatest(detail.latestVersion);
            latestRef.current = detail.latestVersion;
            setOutcome(undefined);
          } else setNewer(detail.latestVersion);
        },
        () => undefined,
      );
    });
  }, [live, ready, read]);

  const floorText = useCallback((fid: string) => floors.find((f) => f.id === fid)?.text, [floors]);
  const loaded = load.state === 'ready' ? load.loaded : undefined;
  const locked = loaded?.item.locked === true;
  // Below Global a scope may change only whether a criterion is on and its parameters' values; everything else is Global's.
  const overriding = !isGlobal(scope);
  const own = loaded !== undefined && loaded.item.from !== 'default' && sameScope(loaded.item.from, scope);
  const inherited = loaded === undefined || loaded.item.from === 'default' ? 'the built-in version' : scopeWords(loaded.item.from);

  // The reasons of a refused save, put where they belong: under a condition, under a parameter, or (the rest) in the summary.
  const placed = useMemo(() => {
    const conditions = new Map<string, CriteriaIssue[]>();
    const params = new Map<string, CriteriaIssue[]>();
    const rest: CriteriaIssue[] = [];
    if (outcome?.kind !== 'refused' || draft === undefined) return { conditions, params, rest };
    for (const i of outcome.issues) {
      const owner = ownerOf(i.path, draft.when);
      const param = /^params\.([^.[]+)/.exec(i.path)?.[1];
      if (owner !== undefined) conditions.set(pathKey(owner), [...(conditions.get(pathKey(owner)) ?? []), i]);
      else if (param !== undefined && paramsOf(draft)[param] !== undefined) params.set(`params.${param}`, [...(params.get(`params.${param}`) ?? []), i]);
      else rest.push(i);
    }
    return { conditions, params, rest };
  }, [outcome, draft]);
  const issues = placed.conditions;

  const change = useCallback((path: Path, next: unknown) => {
    setDraft((d) => (d === undefined ? d : { ...d, when: setAt(d.when, path, next) }));
    setOutcome((o) => (o?.kind === 'saved' ? undefined : o));
  }, []);
  const rebuild = useCallback((make: (tree: unknown) => unknown) => {
    setDraft((d) => {
      if (d === undefined) return d;
      const next = make(d.when);
      return next === undefined ? d : { ...d, when: next };
    });
    setOutcome((o) => (o?.kind === 'saved' ? undefined : o));
  }, []);
  const edit = (patch: Partial<CriterionDto>): void => {
    setDraft((d) => (d === undefined ? d : { ...d, ...patch }));
    setOutcome((o) => (o?.kind === 'saved' ? undefined : o));
  };

  const nameId = useId();
  const empty = draft === undefined ? undefined : unfilled(draft);
  const reason = locked ? LOCKED_REASON : empty !== undefined && empty.conditions.length + empty.params.length > 0 ? 'Fill in every value first.' : !dirty ? 'Nothing has changed yet.' : undefined;

  const save = async (): Promise<void> => {
    if (draft === undefined || busy.current) return;
    busy.current = true;
    setSaving(true);
    try {
      const answer = await api.saveCriterion({ criterion: toWire(draft), scope, fromVersion: latest });
      if (answer.ok) {
        const saved = { ...draft, ...(answer.criterion ?? {}), version: answer.version ?? draft.version };
        setBase(saved);
        setDraft(saved);
        const version = answer.version ?? latest + 1;
        setLatest(version);
        latestRef.current = version;
        // What the scope now carries: its own copy, so the note and Reset follow the save.
        setLoad((l) => (l.state === 'ready' ? { state: 'ready', loaded: { ...l.loaded, item: { ...l.loaded.item, from: { level: scope.level, key: scope.key } } } } : l));
        setNewer(undefined);
        setOutcome({ kind: 'saved', version });
      } else if ('issues' in answer) setOutcome({ kind: 'refused', issues: answer.issues });
      else if ('latest' in answer) {
        setOutcome({ kind: 'stale', latest: answer.latest });
        setNewer(answer.latest);
      } else setOutcome({ kind: 'message', text: answer.message });
    } catch (e) {
      setOutcome({ kind: 'message', text: `${messageOf(e)} Nothing was saved.` });
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  /** Take the newer version from the service in place of the draft. */
  const takeNewer = (): void => {
    void read().then(
      ([detail]) => {
        setBase(detail.item.criterion);
        setDraft(detail.item.criterion);
        setLatest(detail.latestVersion);
        latestRef.current = detail.latestVersion;
        setNewer(undefined);
        setOutcome(undefined);
      },
      (e: unknown) => setOutcome({ kind: 'message', text: `${messageOf(e)} Your edits are still here.` }),
    );
  };
  /** Keep the edits: the next Save starts from the newer version and replaces it, which is now the person's choice. */
  const keepMine = (): void => {
    if (newer === undefined) return;
    setLatest(newer);
    latestRef.current = newer;
    setNewer(undefined);
    setOutcome(undefined);
  };

  /** Take this scope's override away: the criterion is read from the scope above again. The saved versions stay in the history. */
  const reset = async (): Promise<void> => {
    setResetting(false);
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    try {
      const answer = await api.resetCriterion({ criterionId: id, scope });
      if (answer.ok) {
        const [detail] = await read();
        setBase(detail.item.criterion);
        setDraft(detail.item.criterion);
        setLatest(detail.latestVersion);
        latestRef.current = detail.latestVersion;
        setLoad((l) => (l.state === 'ready' ? { state: 'ready', loaded: { ...l.loaded, item: detail.item, latest: detail.latestVersion } } : l));
        setNewer(undefined);
        setOutcome({ kind: 'message', text: `Reset: ${scopeWords(scope)} follows ${detail.item.from === 'default' ? 'the built-in version' : scopeWords(detail.item.from)} again.` });
      } else setOutcome({ kind: 'message', text: 'message' in answer ? answer.message : 'The override could not be reset. Nothing was changed.' });
    } catch (e) {
      setOutcome({ kind: 'message', text: `${messageOf(e)} Nothing was reset.` });
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  const back = (): void => (dirty ? setLeaving(true) : onClose());

  if (load.state === 'loading') return <LoadingRows count={3} label="Loading the criterion" />;
  if (load.state === 'failed') {
    return (
      <ErrorState title={load.missing ? `There is no criterion ${id}` : 'Could not load the criterion'} hint={load.missing ? 'It may have been deleted. Nothing was changed.' : `${load.message} Nothing was changed.`}>
        {load.missing ? null : (
          <Button variant="primary" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </Button>
        )}
        <Button onClick={onClose}>Back to the list</Button>
      </ErrorState>
    );
  }
  if (draft === undefined || loaded === undefined) return null;

  const params = paramsOf(draft);
  const ctx: ConditionsContext = { facts: loaded.facts.facts, operators: loaded.facts.operators, disabled: locked || overriding, params, issues, floorText, change, edit: rebuild };
  const nonCondition = placed.rest;
  const nameOf = (p: Path): string => `Condition ${allPaths(draft.when).filter((q) => kindOf(getAt(draft.when, q)) === 'test').findIndex((q) => pathKey(q) === pathKey(p)) + 1}`;

  return (
    <section className="crit-editor" aria-label={`Edit ${draft.label}`}>
      <div className="crit-editor__bar">
        <Button onClick={back}>Back to the list</Button>
        <span className="crit-meta">
          {draft.id}, version {base?.version ?? draft.version}
        </span>
      </div>
      <h3 ref={title} tabIndex={-1} className="crit-editor__title">
        {locked ? 'View' : overriding ? 'Override' : 'Edit'} {base?.label ?? draft.label}
        {overriding ? <span className="crit-editor__at">{` at ${scopeWords(scope)}`}</span> : null}
      </h3>
      {overriding && !locked ? (
        <p className="crit-note" data-tone="quiet" role="note">
          <Tag tone={own ? 'success' : 'neutral'}>{own ? 'Overridden here' : 'Not overridden here'}</Tag>{' '}
          {own ? `This scope has its own copy. PRs from ${scopeWords(scope)} use it.` : `PRs from ${scopeWords(scope)} read ${inherited} until you save a change.`} You can change whether it is on and its parameters&apos; values. Its conditions are Global&apos;s.
        </p>
      ) : null}
      {locked ? (
        <p className="crit-note" data-tone="quiet" role="note">
          <Tag tone="info">Locked, read only</Tag> {LOCKED_REASON}
        </p>
      ) : null}

      <div className="crit-editor__split">
      <div className="crit-editor__form">
      <div className="crit-editor__fields">
        <Field label="Name" wide>
          <input type="text" id={nameId} value={draft.label} maxLength={120} disabled={locked || overriding} autoComplete="off" onChange={(e) => edit({ label: e.target.value })} />
        </Field>
        <Field label="Description" wide>
          <textarea rows={2} value={draft.description ?? ''} maxLength={500} disabled={locked || overriding} onChange={(e) => edit({ description: e.target.value })} />
        </Field>
        <label className="crit-check">
          <input type="checkbox" checked={draft.enabled} disabled={locked} onChange={(e) => edit({ enabled: e.target.checked })} />
          <span>{draft.enabled ? 'On' : 'Off'}: {draft.enabled ? 'in use' : 'kept but not used until turned on'}</span>
        </label>
      </div>

      <h4 className="crit-editor__sub">Conditions</h4>
      <p className="crit-hint">A condition that cannot be worked out for a PR (a fact that is unknown) leaves the PR out, and says why.</p>
      <Conditions tree={draft.when} ctx={ctx} />

      <Params
        params={params}
        uses={paramUses(draft.when)}
        nameOf={nameOf}
        disabled={locked}
        valuesOnly={overriding}
        issues={placed.params}
        floorText={floorText}
        onChange={(next: Record<string, ParamDef>) => edit({ params: Object.keys(next).length === 0 ? undefined : next } as Partial<CriterionDto>)}
      />

      <div aria-live="polite" className="crit-outcome">
        {outcome?.kind === 'saved' ? (
          <p className="crit-note" data-tone="good" role="status">
            {overriding ? `Saved as version ${String(outcome.version)} of the override. PRs from ${scopeWords(scope)} use it now.` : `Saved as version ${String(outcome.version)}. The queue and every view use it now.`}
          </p>
        ) : null}
      </div>
      {outcome?.kind === 'refused' ? (
        <div className="crit-refused" role="alert">
          <p className="crit-note" data-tone="problem">
            <strong>Not saved: {outcome.issues.length === 1 ? 'one reason' : `${outcome.issues.length} reasons`}.</strong> Nothing was changed.
          </p>
          <IssueList issues={nonCondition} floorText={floorText} />
          {nonCondition.length < outcome.issues.length ? <p className="crit-hint">{nonCondition.length === 0 ? (outcome.issues.length === 1 ? 'It is shown under its condition, parameter or group.' : 'They are shown under their conditions, parameters and groups.') : 'The others are shown under their conditions, parameters and groups.'}</p> : null}
        </div>
      ) : null}
      {outcome?.kind === 'message' ? (
        <p className="crit-note" data-tone="problem" role="alert">
          {outcome.text}
        </p>
      ) : null}
      {newer !== undefined ? (
        <div className="crit-refused" role="alert">
          <p className="crit-note" data-tone="problem">
            <strong>Version {newer} was saved in another window.</strong> Yours started from version {latest}. {outcome?.kind === 'stale' ? 'Nothing was overwritten.' : 'Saving now would replace it.'}
          </p>
          <div className="crit-actions">
            <Button onClick={takeNewer}>{`Load version ${newer} and drop my edits`}</Button>
            <Button onClick={keepMine}>{`Keep my edits and start from version ${newer}`}</Button>
          </div>
        </div>
      ) : null}

      <div className="crit-actions">
        <ReasonButton variant="primary" reason={reason} loading={saving} onClick={() => void save()}>
          {overriding ? 'Save override as next version' : 'Save as next version'}
        </ReasonButton>
        {overriding && !locked ? (
          <ReasonButton reason={own ? undefined : `${scopeWords(scope)} has no override of its own to reset.`} loading={saving} onClick={() => setResetting(true)}>
            Reset to {inherited}
          </ReasonButton>
        ) : null}
        {reason !== undefined && !locked ? <span className="crit-hint">{reason}</span> : null}
      </div>

      </div>
      {locked ? null : <Preview api={api} scope={scope} draft={empty !== undefined && empty.conditions.length + empty.params.length === 0 ? toWire(draft) : undefined} changed={dirty} {...(previewWait === undefined ? {} : { wait: previewWait })} />}
      </div>

      {locked || base === undefined ? null : <History api={api} scope={scope} id={draft.id} facts={loaded.facts.facts} current={base} latest={latest} locked={locked} dirty={dirty} onRestored={takeNewer} />}

      <ConfirmDialog open={resetting} title="Reset the override" confirmLabel="Reset override" tone="danger" onCancel={() => setResetting(false)} onConfirm={() => void reset()}>
        <p>{`${scopeWords(scope)} will follow ${inherited} again. Its saved versions stay in the history.`}</p>
      </ConfirmDialog>
      <ConfirmDialog open={leaving} title="Discard your changes" confirmLabel="Discard changes" tone="danger" onCancel={() => setLeaving(false)} onConfirm={() => { setLeaving(false); onClose(); }}>
        <p>You changed {draft.label} and have not saved. Leaving now drops the changes.</p>
      </ConfirmDialog>
    </section>
  );
}
