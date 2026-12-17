// The Activity service: the one writer (`activity.record`) and the reader. See ADR-0017, F13 US4, AC-F00-8.5.
// An entry says what happened, when, why (rule, criterion or click), the outcome, which click caused a post, and what a
// run cost. Everything stored passes through core redaction first, so a token that slips into a field never reaches
// the store or the view (constitution XI, ADR-0005).

import type { ActivityData, ActivityEntry, ActivityKind, ActivityQuery, ActivityRecorder, Clock, Ids, Principal, Ulid } from '@prdash/contracts';
import { redactSecrets, redactString, type CorrelationIds } from '@prdash/core';
import type { ActivityRow, ActivityStore } from './store.js';

export interface ActivityDeps {
  store: ActivityStore;
  clock: Clock;
  ids: Ids;
  /** The ids of the work in progress, normally `loggerFactory.current`. Defaults to none. */
  correlation?: () => CorrelationIds;
}

type Of<K extends ActivityKind> = Extract<ActivityData, { kind: K }>;
export type SyncActivity = Omit<Of<'sync'>, 'kind'>;
export type RunActivity = Omit<Of<'agent-run'>, 'kind'>;

export interface Activity {
  /** The only writer. Pass it to `actions` as its `recorder`. */
  readonly recorder: ActivityRecorder;
  /** The reader behind the Activity view and the diagnostics bundle. */
  readonly query: ActivityQuery;
  /** One sync cycle for a source: subject is the source id. */
  recordSync(who: Principal, data: SyncActivity, why?: string): Promise<ActivityEntry>;
  /** One step of an agent run: subject is the PR key, the run id and cost come from the data. */
  recordRun(who: Principal, data: RunActivity, pr?: string, why?: string): Promise<ActivityEntry>;
}

const usd = (micros: number): string => `$${(micros / 1_000_000).toFixed(micros < 10_000 ? 4 : 2)}`;
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** One line, rendered from the data. Never PR text: titles are stored on the PR, not copied here. */
export function summarize(data: ActivityData): string {
  switch (data.kind) {
    case 'sync':
      return `Synced ${data.source}: ${plural(data.prsChanged, 'PR')} changed, ${plural(data.events, 'event')}, ${plural(data.apiCalls, 'API call')}${data.partial === undefined ? '' : ` (partial: ${data.partial})`}`;
    case 'agent-run': {
      const on = `${data.engine}${data.model === undefined ? '' : ` (${data.model})`}`;
      if (data.phase === 'finished') {
        const cost = data.costMicros === undefined ? '' : data.costMicros === null ? ', cost unknown' : `, cost ${usd(data.costMicros)}`;
        return `Agent run finished on ${on}${cost}`;
      }
      const reason = data.reason === undefined ? '' : `: ${data.reason}`;
      return `Agent run ${data.phase} on ${on}${reason}`;
    }
    case 'post':
      return `${data.result === 'succeeded' ? 'Posted' : 'Failed to post'} ${data.actionKind} from ${data.surface}`;
    case 'settings':
      return `Changed ${data.key} at ${data.scope}`;
    case 'criteria':
      return `Criterion ${data.criterionId} saved, version ${data.fromVersion} to ${data.toVersion}, at ${data.scope}`;
    case 'credentials':
      return `Credential ${data.ref}: ${data.event}`;
    case 'focus':
      return `Focus: ${data.event.replace('-', ' ')}, ${data.detail}`;
    case 'notify':
      return `Notified through ${data.channel}: ${data.what}`;
    case 'system':
      return `${data.event}: ${data.detail}`;
  }
}

/** What caused it, when the caller did not say: the click behind a post, or the rule, criterion or click behind a run. */
export function defaultWhy(data: ActivityData): string | undefined {
  if (data.kind === 'post') return `click ${data.actionId} on ${data.surface}${data.key === undefined ? '' : `, key ${data.key}`}`;
  if (data.kind === 'agent-run') {
    const { ruleIds, criterion, manualActionId } = data.trigger;
    const parts = [
      ...(ruleIds !== undefined && ruleIds.length > 0 ? [`rule ${ruleIds.join(', ')}`] : []),
      ...(criterion === undefined ? [] : [`criterion ${criterion}`]),
      ...(manualActionId === undefined ? [] : [`click ${manualActionId}`]),
    ];
    return parts.length > 0 ? parts.join('; ') : undefined;
  }
  return undefined;
}

function subjectOf(data: ActivityData): string | undefined {
  if (data.kind === 'sync') return data.source;
  if (data.kind === 'settings') return data.scope;
  if (data.kind === 'criteria') return data.scope;
  if (data.kind === 'focus') return data.prKey;
  return undefined;
}

/** A settings entry whose key names a secret must not show the values; the key's name drives redaction as for the logger. */
function redactData(data: ActivityData): ActivityData {
  if (data.kind === 'settings') {
    const kept = redactSecrets({ [data.key]: { from: data.from, to: data.to } }) as Record<string, { from: unknown; to: unknown }>;
    const values = kept[data.key];
    return redactSecrets({ ...data, from: values?.from, to: values?.to }) as ActivityData;
  }
  return redactSecrets(data) as ActivityData;
}

const compact = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

function toEntry(row: ActivityRow): ActivityEntry {
  const owner: Principal = { id: row.ownerId as Ulid, kind: 'local' };
  return {
    id: row.id as Ulid,
    owner,
    at: row.at,
    ...(row.subject === null ? {} : { subject: row.subject }),
    summary: row.summary,
    ...(row.why === null ? {} : { why: row.why }),
    data: JSON.parse(row.data) as ActivityData,
    correlation: JSON.parse(row.correlation) as CorrelationIds,
  };
}

export function createActivity(deps: ActivityDeps): Activity {
  const { store, clock, ids } = deps;

  const record = async (who: Principal, data: ActivityData, subject?: string, why?: string): Promise<ActivityEntry> => {
    const clean = redactData(data);
    const reason = why ?? defaultWhy(clean);
    const subj = subject ?? subjectOf(clean);
    const actionId = clean.kind === 'post' ? clean.actionId : clean.kind === 'agent-run' ? clean.trigger.manualActionId : undefined;
    const runId = clean.kind === 'agent-run' ? clean.runId : undefined;
    const correlation = compact({
      ...(deps.correlation?.() ?? {}),
      principalId: who.id,
      ...(actionId === undefined ? {} : { actionId }),
      ...(runId === undefined ? {} : { runId }),
    }) as CorrelationIds;
    const row: ActivityRow = {
      id: ids.ulid(),
      ownerId: who.id,
      kind: clean.kind,
      at: clock.now(),
      subject: subj === undefined ? null : redactString(subj),
      summary: redactString(summarize(clean)),
      why: reason === undefined ? null : redactString(reason),
      actionId: actionId ?? null,
      runId: runId ?? null,
      costMicros: clean.kind === 'agent-run' && typeof clean.costMicros === 'number' ? clean.costMicros : null,
      durationMs: (clean.kind === 'sync' || clean.kind === 'agent-run') && clean.durationMs !== undefined ? clean.durationMs : null,
      correlation: JSON.stringify(correlation),
      data: JSON.stringify(clean),
    };
    await store.append(row);
    return toEntry(row);
  };

  const query: ActivityQuery = {
    async list(who, filter) {
      const rows = await store.query({
        ownerId: who.id,
        ...(filter.kinds === undefined ? {} : { kinds: filter.kinds }),
        ...(filter.subject === undefined ? {} : { subject: filter.subject }),
        ...(filter.from === undefined ? {} : { from: filter.from }),
        ...(filter.to === undefined ? {} : { to: filter.to }),
        limit: filter.limit,
      });
      return rows.map(toEntry);
    },
    async dailyTotals(who, day) {
      const rows = await store.query({ ownerId: who.id, kinds: ['agent-run', 'post'], limit: Number.MAX_SAFE_INTEGER });
      const today = rows.filter((r) => clock.localDay(r.at) === day);
      const finished = today.filter((r) => r.kind === 'agent-run' && (JSON.parse(r.data) as { phase: string }).phase === 'finished');
      return {
        runs: finished.length,
        costMicros: finished.reduce((sum, r) => sum + (r.costMicros ?? 0), 0),
        posts: today.filter((r) => r.kind === 'post' && (JSON.parse(r.data) as { result: string }).result === 'succeeded').length,
      };
    },
  };

  return {
    recorder: { record },
    query,
    recordSync: (who, data, why) => record(who, { kind: 'sync', ...data }, undefined, why),
    recordRun: (who, data, pr, why) => record(who, { kind: 'agent-run', ...data }, pr, why),
  };
}
