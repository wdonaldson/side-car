import { useCallback, useEffect, useState } from 'react';
import { ApiError, type ApiClient, type CriteriaIssue, type CriteriaVersionsResponse, type CriterionDto } from '@prdash/shared';
import { Button, ConfirmDialog, Tag } from '../../ui/index.js';
import { IssueList } from './Conditions.js';
import { ReasonButton } from './ReasonButton.js';
import { GLOBAL_SCOPE, type Scope } from './scope.js';
import { describeCriterion, onlyHere, type Fact, type Line } from './editor-model.js';

/** What the history needs of the API client. */
export type CriteriaHistoryApi = Pick<ApiClient, 'criterionVersions' | 'restoreCriterion'>;

type Version = CriteriaVersionsResponse['versions'][number];
type Load = { state: 'idle' } | { state: 'loading' } | { state: 'ready'; versions: Version[] } | { state: 'failed'; message: string };
type Outcome = { kind: 'restored'; from: number; to: number } | { kind: 'refused'; issues: CriteriaIssue[] } | { kind: 'message'; text: string };

const messageOf = (e: unknown): string => (e instanceof ApiError ? e.message : 'The service did not answer.');

const ACTION_WORDS: Readonly<Record<string, string>> = {
  save: 'Saved',
  import: 'Imported from a rule pack',
  reset: 'Reset to the built-in version',
  delete: 'Deleted',
  disable: 'Turned off',
};
const actionWords = (v: Version): string => (v.action === 'restore' ? `Restored from version ${String(v.restoredFrom ?? '?')}` : (ACTION_WORDS[v.action] ?? v.action));
const whenWords = (ms: number): string => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function Lines({ lines, only, mark }: { lines: readonly Line[]; only: readonly boolean[]; mark: string }) {
  return (
    <ul className="crit-lines">
      {lines.map((l, i) => (
        <li key={`${String(i)}:${l.text}`} className="crit-lines__line" data-only={only[i] ? true : undefined} style={{ paddingInlineStart: `calc(${String(l.depth)} * var(--space-3))` }}>
          {only[i] ? <span className="ui-visually-hidden">{mark}: </span> : null}
          {l.text}
        </li>
      ))}
    </ul>
  );
}

/**
 * The history of one criterion (F17 T021, AC-F17-1.3): every version newest first with what was done, by whom (this app has one person,
 * so "You") and when; a version opens read only beside the current one with the lines that differ marked in words as well as colour;
 * Restore writes that version's value as a new latest version (the older rows are never touched). A restore the service refuses,
 * because the value no longer validates today, says why and changes nothing.
 */
export function History({
  api,
  id,
  scope = GLOBAL_SCOPE,
  facts,
  current,
  latest,
  locked,
  dirty,
  onRestored,
}: {
  api: CriteriaHistoryApi;
  id: string;
  scope?: Scope;
  facts: readonly Fact[];
  /** The criterion as saved now, to read an old version against. */
  current: CriterionDto;
  /** The latest version the editor knows; the history is read again when it moves. */
  latest: number;
  locked: boolean;
  /** The form holds edits that a restore would drop. */
  dirty: boolean;
  onRestored: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [load, setLoad] = useState<Load>({ state: 'idle' });
  const [viewing, setViewing] = useState<number | undefined>();
  const [outcome, setOutcome] = useState<Outcome | undefined>();
  const [confirm, setConfirm] = useState<number | undefined>();
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const read = useCallback(async (): Promise<Version[]> => (await api.criterionVersions({ id, level: scope.level, key: scope.key })).versions, [api, id, scope.level, scope.key]);

  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    setLoad((l) => (l.state === 'ready' ? l : { state: 'loading' }));
    read().then(
      (versions) => live && setLoad({ state: 'ready', versions }),
      (e: unknown) => live && setLoad({ state: 'failed', message: messageOf(e) }),
    );
    return () => {
      live = false;
    };
  }, [open, read, latest, attempt]);

  const versions = load.state === 'ready' ? load.versions : [];
  const newest = versions[0]?.version ?? 0;

  const restore = async (toVersion: number): Promise<void> => {
    setBusy(true);
    setConfirm(undefined);
    try {
      const answer = await api.restoreCriterion({ criterionId: id, scope, toVersion, fromVersion: newest });
      if (answer.ok) {
        setOutcome({ kind: 'restored', from: toVersion, to: answer.version ?? newest + 1 });
        setViewing(undefined);
        onRestored();
        setAttempt((n) => n + 1);
      } else if ('issues' in answer) setOutcome({ kind: 'refused', issues: answer.issues });
      else if ('latest' in answer) {
        setOutcome({ kind: 'message', text: `Version ${String(answer.latest)} was saved in another window, so nothing was restored. The history below is up to date.` });
        setAttempt((n) => n + 1);
      } else setOutcome({ kind: 'message', text: answer.message });
    } catch (e) {
      setOutcome({ kind: 'message', text: `${messageOf(e)} Nothing was restored.` });
    } finally {
      setBusy(false);
    }
  };

  const shown = viewing === undefined ? undefined : versions.find((v) => v.version === viewing);
  const then = shown === undefined ? [] : describeCriterion(shown.criterion, facts);
  const now = describeCriterion(current, facts);

  return (
    <section className="crit-history" aria-label="History">
      <h4 className="crit-editor__sub">
        History
      </h4>
      {!open ? (
        <>
          <p className="crit-hint">Every save, restore and reset is kept. Open an old version to read it beside the current one, and restore it as a new version.</p>
          <div className="crit-actions">
            <Button onClick={() => setOpen(true)}>Show history</Button>
          </div>
        </>
      ) : (
        <>
          <div className="crit-actions">
            <Button onClick={() => { setOpen(false); setViewing(undefined); setOutcome(undefined); setLoad({ state: 'idle' }); }}>Hide history</Button>
          </div>
          <div aria-live="polite">
            {outcome?.kind === 'restored' ? (
              <p className="crit-note" data-tone="good" role="status">
                Restored version {outcome.from} as version {outcome.to}. The queue and every view use it now.
              </p>
            ) : null}
          </div>
          {outcome?.kind === 'refused' ? (
            <div className="crit-refused" role="alert">
              <p className="crit-note" data-tone="problem">
                <strong>Not restored.</strong> That version no longer passes today&apos;s checks. Nothing was changed.
              </p>
              <IssueList issues={outcome.issues} floorText={() => undefined} />
            </div>
          ) : null}
          {outcome?.kind === 'message' ? (
            <p className="crit-note" data-tone="problem" role="alert">
              {outcome.text}
            </p>
          ) : null}
          {load.state === 'loading' ? <p className="crit-hint">Reading the history…</p> : null}
          {load.state === 'failed' ? (
            <div className="crit-note" data-tone="problem" role="alert">
              <p>{`The history could not be read. ${load.message}`}</p>
              <Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
            </div>
          ) : null}
          {load.state === 'ready' && versions.length === 0 ? <p className="crit-hint">There is no saved version yet: this is the built-in one. The first save starts the history.</p> : null}
          {versions.length > 0 ? (
            <ol className="crit-versions" aria-label="Versions, newest first">
              {versions.map((v) => {
                const isNewest = v.version === newest;
                const who = 'You';
                const name = `Version ${String(v.version)}, ${actionWords(v).toLowerCase()}, ${who.toLowerCase()}, ${whenWords(v.savedAt)}`;
                const reason = locked ? 'A platform view has no versions to restore.' : isNewest ? 'This is the current version.' : undefined;
                return (
                  <li key={v.version} className="crit-version">
                    <div role="group" aria-label={name} className="crit-version__body">
                      <div className="crit-node-head">
                        <strong>Version {v.version}</strong>
                        {isNewest ? <Tag tone="info">Current</Tag> : null}
                        <span>{actionWords(v)}</span>
                        <span>{who}</span>
                        <time dateTime={new Date(v.savedAt).toISOString()}>{whenWords(v.savedAt)}</time>
                      </div>
                      <div className="crit-actions">
                        <Button aria-expanded={viewing === v.version} aria-label={`${viewing === v.version ? 'Close' : 'Open'} version ${String(v.version)}`} onClick={() => setViewing(viewing === v.version ? undefined : v.version)}>
                          {viewing === v.version ? 'Close' : 'Open'}
                        </Button>
                        <ReasonButton reason={reason} label={`Restore version ${String(v.version)}`} loading={busy} onClick={() => (dirty ? setConfirm(v.version) : void restore(v.version))}>
                          Restore
                        </ReasonButton>
                      </div>
                      {viewing === v.version ? (
                        <div className="crit-compare" role="group" aria-label={`Version ${String(v.version)} compared with the current version`}>
                          <p className="crit-hint">Read only. A line marked as only in one of them is a difference.</p>
                          <div className="crit-compare__panes">
                            <div>
                              <h5 className="crit-preview__sub">{`Version ${String(v.version)}`}</h5>
                              <Lines lines={then} only={onlyHere(then, now)} mark={`Only in version ${String(v.version)}`} />
                            </div>
                            <div>
                              <h5 className="crit-preview__sub">{isNewest ? 'Current (the same)' : `Current, version ${String(newest)}`}</h5>
                              <Lines lines={now} only={onlyHere(now, then)} mark="Only in the current version" />
                            </div>
                          </div>
                          {then.length > 0 && !onlyHere(then, now).includes(true) && !onlyHere(now, then).includes(true) ? <p className="crit-hint">There is no difference.</p> : null}
                        </div>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ol>
          ) : null}
        </>
      )}
      <ConfirmDialog
        open={confirm !== undefined}
        title="Restore and drop your changes"
        confirmLabel="Restore"
        tone="danger"
        onCancel={() => setConfirm(undefined)}
        onConfirm={() => confirm !== undefined && void restore(confirm)}
      >
        <p>You changed this criterion and have not saved. Restoring version {confirm} drops those changes and saves the restored version as the newest one.</p>
      </ConfirmDialog>
    </section>
  );
}
