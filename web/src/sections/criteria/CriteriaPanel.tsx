import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ApiError, LIVE_KEY_CRITERIA, type ApiClient, type CriteriaItem, type CriteriaListResponse } from '@prdash/shared';
import { Button, ConfirmDialog, EmptyState, ErrorState, LoadingRows, Tag } from '../../ui/index.js';
import { Editor, type CriteriaEditorApi } from './Editor.js';
import { ReasonButton } from './ReasonButton.js';
import { GLOBAL_SCOPE, SCOPE_LEVELS, isGlobal, sameScope, scopeWords, type Scope } from './scope.js';
import './criteria.css';
import './editor.css';

/** What the panel needs of the API client: the list of criteria, the floors, and what the editor reads and writes. */
export type CriteriaPanelApi = Pick<ApiClient, 'criteria' | 'criteriaFloors'> & CriteriaEditorApi;

type Override = CriteriaListResponse['overrideScopes'][number];

/** Tells the listener which keys the service says to read again; returns the way to stop listening (the shell's live channel). */
export type CriteriaLive = (listener: (keys: readonly string[]) => void) => () => void;

type Floor = { id: string; text: string };
type Load = { state: 'loading' } | { state: 'ready'; criteria: CriteriaItem[]; floors: Floor[]; overrideCount: number; overrideScopes: Override[] } | { state: 'failed'; message: string };

const messageOf = (e: unknown): string => (e instanceof ApiError ? e.message : 'The service did not answer.');

/** Where a criterion comes from, in words: the built-in pack, or the scope that carries it. */
function scopeName(from: CriteriaItem['from']): string {
  if (from === 'default') return 'Built in';
  if (from.level === 'global') return 'Global';
  return `${from.level[0]?.toUpperCase() ?? ''}${from.level.slice(1)} ${from.key}`;
}

/** A calendar day in UTC, `2026-11-06`: the same in every time zone, so the note reads the same for everyone. */
const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10);

/** The criteria grouped by their group, in the order the groups first appear. */
function grouped(criteria: readonly CriteriaItem[]): { group: string; items: CriteriaItem[] }[] {
  const out: { group: string; items: CriteriaItem[] }[] = [];
  for (const c of criteria) {
    const group = c.criterion.group ?? 'Other';
    const found = out.find((g) => g.group === group);
    if (found === undefined) out.push({ group, items: [c] });
    else found.items.push(c);
  }
  return out;
}

const LOCKED_VIEW = 'A platform view cannot be changed: it can be read, to see why a PR is in it.';
export const FLOOR_REASON = 'A floor is part of the product: no criterion or setting can change it.';

function Row({ item, scope, onOpen, onReset, onScope }: { item: CriteriaItem; scope: Scope; onOpen: (id: string) => void; onReset: (item: CriteriaItem) => void; onScope: (scope: Scope) => void }) {
  const { criterion: c } = item;
  const broken = item.issues.length > 0;
  const below = !isGlobal(scope);
  const here = below && item.from !== 'default' && sameScope(item.from, scope);
  const others = item.overriddenAt.filter((s) => !sameScope(s, scope));
  return (
    <li className="criteria-row" aria-label={c.label} data-criterion={c.id}>
      <span className="criteria-row__name">
        <strong>{c.label}</strong>
        <span className="criteria-meta">
          Version {c.version}, {scopeName(item.from)}
        </span>
      </span>
      <span className="criteria-row__tags">
        {item.locked ? <Tag tone="info">Locked, read only</Tag> : null}
        {here ? <Tag tone="success">Overridden here</Tag> : null}
        {item.overriddenAt.length > 0 ? <Tag tone="neutral">{`Overridden at ${String(item.overriddenAt.length)} ${item.overriddenAt.length === 1 ? 'scope' : 'scopes'}`}</Tag> : null}
        {broken ? <Tag tone="danger">Turned off, does not validate</Tag> : c.enabled ? <Tag tone="success">On</Tag> : <Tag>Off</Tag>}
      </span>
      <span className="criteria-row__tags">
        {item.locked ? (
          <>
            <Button aria-label={`View ${c.label}`} onClick={() => onOpen(c.id)}>
              View
            </Button>
            <ReasonButton reason={LOCKED_VIEW} label={`${below ? 'Override' : 'Edit'} ${c.label}`} onClick={() => undefined}>
              {below ? 'Override' : 'Edit'}
            </ReasonButton>
          </>
        ) : below ? (
          <>
            <Button aria-label={`${here ? 'Edit override of' : 'Override'} ${c.label}`} onClick={() => onOpen(c.id)}>
              {here ? 'Edit override' : 'Override'}
            </Button>
            {here ? (
              <Button aria-label={`Reset ${c.label} here`} onClick={() => onReset(item)}>
                Reset
              </Button>
            ) : null}
          </>
        ) : (
          <Button aria-label={`Edit ${c.label}`} onClick={() => onOpen(c.id)}>
            Edit
          </Button>
        )}
      </span>
      {broken
        ? item.issues.map((i) => (
            <p className="criteria-note" data-tone="problem" key={`${i.path}:${i.message}`}>
              {i.message}
            </p>
          ))
        : null}
      {others.length > 0 ? (
        <p className="criteria-note" data-tone="quiet">
          Overridden at:{' '}
          {others.map((s) => (
            <Button key={`${s.level}:${s.key}`} aria-label={`Show ${scopeWords(s)}`} onClick={() => onScope(s)}>
              {scopeWords(s)}
            </Button>
          ))}
        </p>
      ) : null}
      {item.matchesNothingSince === undefined || broken || !c.enabled ? null : (
        <p className="criteria-note" data-tone="quiet">
          Matches nothing: it last matched on {dayOf(item.matchesNothingSince)}, 30 days or more ago. Check its conditions.
        </p>
      )}
    </li>
  );
}

/**
 * Settings → Views and criteria (F17 T019, AC-F17-1.1): every criterion in force at Global by its group, with its state, version
 * and where it comes from; the platform views are listed locked and read only; the floors no criterion can get past are listed
 * after them; a criterion that has matched nothing for 30 days says so. The list reads again, in place, when the service says the
 * criteria changed, so a change made anywhere shows without a reload.
 */
export function CriteriaPanel({
  api,
  live,
  crit,
  onCrit,
  scope: scopeProp,
  onScope,
}: {
  api: CriteriaPanelApi;
  live?: CriteriaLive;
  crit?: string | undefined;
  onCrit?: ((id: string | undefined) => void) | undefined;
  /** The scope the address names (`scope=`); Global when left out. */
  scope?: Scope | undefined;
  /** Tells the shell to put another scope in the address. */
  onScope?: ((scope: Scope) => void) | undefined;
}) {
  const headingId = useId();
  const [shown, setShown] = useState<Scope>(scopeProp ?? GLOBAL_SCOPE);
  useEffect(() => setShown(scopeProp ?? GLOBAL_SCOPE), [scopeProp?.level, scopeProp?.key]);
  const scope = shown;
  const [notice, setNotice] = useState<string | undefined>();
  const [resetting, setResetting] = useState<CriteriaItem | undefined>();
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const quiet = useRef(false);
  // The criterion being edited: the address says which (`crit=`), and opening or leaving one tells the shell to change it.
  const [open, setOpen] = useState<string | undefined>(crit);
  useEffect(() => setOpen(crit), [crit]);
  const chooseScope = useCallback(
    (next: Scope) => {
      setShown(next);
      setOpen(undefined);
      setNotice(undefined);
      onScope?.(next);
    },
    [onScope],
  );
  const choose = useCallback(
    (id: string | undefined) => {
      setOpen(id);
      onCrit?.(id);
    },
    [onCrit],
  );

  useEffect(() => {
    let current = true;
    const keep = quiet.current;
    quiet.current = false;
    setLoad((s) => (s.state === 'ready' ? s : { state: 'loading' }));
    Promise.all([api.criteria(isGlobal(scope) ? {} : { level: scope.level, key: scope.key }), api.criteriaFloors()]).then(
      ([list, floors]) => current && setLoad({ state: 'ready', criteria: list.criteria, floors: floors.floors, overrideCount: list.overrideCount, overrideScopes: list.overrideScopes }),
      (e: unknown) => current && setLoad((s) => (keep && s.state === 'ready' ? s : { state: 'failed', message: messageOf(e) })),
    );
    return () => {
      current = false;
    };
  }, [api, attempt, scope.level, scope.key]);

  const refresh = useCallback(() => {
    quiet.current = true;
    setAttempt((n) => n + 1);
  }, []);
  useEffect(() => {
    if (live === undefined) return undefined;
    return live((keys) => {
      if (keys.includes(LIVE_KEY_CRITERIA)) refresh();
    });
  }, [live, refresh]);

  const reset = async (item: CriteriaItem): Promise<void> => {
    setResetting(undefined);
    try {
      const answer = await api.resetCriterion({ criterionId: item.criterion.id, scope });
      setNotice(answer.ok ? `Reset: ${item.criterion.label} at ${scopeWords(scope)} follows the scope above it again.` : 'message' in answer ? answer.message : `${item.criterion.label} could not be reset. Nothing was changed.`);
      if (answer.ok) refresh();
    } catch (e) {
      setNotice(`${messageOf(e)} Nothing was reset.`);
    }
  };

  return (
    <section className="criteria-panel" aria-labelledby={headingId}>
      <h2 id={headingId}>Views and criteria</h2>
      <ScopeBar scope={scope} overrideCount={load.state === 'ready' ? load.overrideCount : undefined} scopes={load.state === 'ready' ? load.overrideScopes : []} onScope={chooseScope} />
      {notice === undefined ? null : (
        <p className="criteria-note" data-tone="quiet" role="status">
          {notice}
        </p>
      )}
      {load.state === 'loading' ? (
        <LoadingRows count={4} label="Loading criteria" />
      ) : load.state === 'failed' ? (
        <ErrorState title="Could not load the criteria" hint={`${load.message} Nothing was changed.`}>
          <Button variant="primary" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </Button>
        </ErrorState>
      ) : open !== undefined ? (
        <Editor api={api} id={open} scope={scope} floors={load.floors} {...(live === undefined ? {} : { live })} onClose={() => choose(undefined)} />
      ) : (
        <>
          {load.criteria.length === 0 ? (
            <EmptyState title="No criteria yet" hint="The built-in views and rules appear here once the service has loaded them. Nothing is hidden: with none, the queue has no views." />
          ) : (
            grouped(load.criteria).map(({ group, items }) => (
              <div className="criteria-group" key={group}>
                <h3>{group}</h3>
                <ul className="criteria-list" aria-label={group}>
                  {items.map((i) => (
                    <Row item={i} key={i.criterion.id} scope={scope} onOpen={choose} onReset={setResetting} onScope={chooseScope} />
                  ))}
                </ul>
              </div>
            ))
          )}
          <div className="criteria-group">
            <h3>Floors</h3>
            <p className="criteria-meta">Rules no criterion can get past, whatever it says. They are listed so you know what a criterion will be refused for.</p>
            <ul className="criteria-list" aria-label="Floors">
              {load.floors.map((f) => (
                <li className="criteria-row" key={f.id} aria-label={f.id}>
                  <span className="criteria-row__name">{f.text}</span>
                  <span className="criteria-row__tags">
                    <Tag tone="info">Locked, read only</Tag>
                  </span>
                  <span className="criteria-row__tags">
                    <ReasonButton reason={FLOOR_REASON} label={`Edit floor ${f.id}`} onClick={() => undefined}>
                      Edit
                    </ReasonButton>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
      <ConfirmDialog open={resetting !== undefined} title="Reset the override" confirmLabel="Reset override" tone="danger" onCancel={() => setResetting(undefined)} onConfirm={() => resetting !== undefined && void reset(resetting)}>
        <p>{resetting === undefined ? '' : `${resetting.criterion.label} at ${scopeWords(scope)} will follow the scope above it again. Its saved versions stay in the history.`}</p>
      </ConfirmDialog>
    </section>
  );
}

/**
 * Which scope the list is for, and the way to change it (F11's scope picker will take this place): Global, each scope that holds an
 * override with how many, and a level and key to open any other. The scope is in the address, so a link opens it.
 */
function ScopeBar({ scope, overrideCount, scopes, onScope }: { scope: Scope; overrideCount: number | undefined; scopes: readonly Override[]; onScope: (s: Scope) => void }) {
  const [level, setLevel] = useState<Scope['level']>('repo');
  const [key, setKey] = useState('');
  const keyId = useId();
  const below = !isGlobal(scope);
  return (
    <section className="criteria-scope" aria-label="Scope">
      <p className="criteria-scope__now">
        <strong>{scopeWords(scope)}</strong>
        {below && overrideCount !== undefined ? <span className="criteria-meta">{overrideCount === 0 ? ' has no overrides of its own.' : ` has ${String(overrideCount)} ${overrideCount === 1 ? 'override' : 'overrides'} of its own.`}</span> : null}
        {below ? <span className="criteria-meta"> A scope may change whether a criterion is on and its parameters&apos; values, not its conditions.</span> : null}
      </p>
      <div className="criteria-scope__list">
        {below ? (
          <Button aria-label="Show Global" onClick={() => onScope(GLOBAL_SCOPE)}>
            Global
          </Button>
        ) : null}
        {scopes
          .filter((s) => !sameScope(s, scope))
          .map((s) => (
            <Button key={`${s.level}:${s.key}`} onClick={() => onScope({ level: s.level, key: s.key })}>
              {`${scopeWords(s)}, ${String(s.count)} ${s.count === 1 ? 'override' : 'overrides'}`}
            </Button>
          ))}
      </div>
      <form
        className="criteria-scope__form"
        onSubmit={(e) => {
          e.preventDefault();
          if (key.trim() !== '') onScope({ level, key: key.trim() });
        }}
      >
        <label>
          <span>Level</span>
          <select value={level} onChange={(e) => setLevel(e.target.value as Scope['level'])}>
            {SCOPE_LEVELS.map((l) => (
              <option key={l} value={l}>
                {l === 'org' ? 'Org' : l[0]?.toUpperCase() + l.slice(1)}
              </option>
            ))}
          </select>
        </label>
        <label htmlFor={keyId}>
          <span>Key (for example gh:github.com/acme/api)</span>
          <input id={keyId} type="text" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} />
        </label>
        <Button type="submit">Show scope</Button>
      </form>
    </section>
  );
}
