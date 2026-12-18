import { describeAgeTrim, describeTrim, enforceAge, enforceQuota, type ItemKind, type QuotaResult } from '../sections/service/quota.js';
import { recurringHandler, type RecurringSpec } from '../sections/service/recurring.js';
import { SERVICE_DEFAULTS, SERVICE_KEYS, readServiceSetting } from '../sections/service/settings.js';
import { join } from 'node:path';
import type { WorkerContribution } from './context.js';

export const QUOTA_KIND = 'service.quota';
export const QUOTA_EVERY_MS = 3_600_000;

export const quotaContribution: WorkerContribution = (ctx) => {
  const { principal, dataDir, worktreeRoot, inUseWorktrees, now, log, settings, record } = ctx;
  // Engine priority: the nice level is read from settings at the start of every pass. The kind of power or network the machine is on holds nothing (#652).
  let nice: number = SERVICE_DEFAULTS.engineNice;
  const beforePass = async (): Promise<void> => {
    nice = await readServiceSetting<number>(settings.resolver, principal, SERVICE_KEYS.engineNice);
  };

  // Disk quota for worktrees and logs, oldest idle first, with an Activity entry when it bites (ADR-0009). Hourly; runs while paused.
  const stuck = new Set<string>();
  const quota: RecurringSpec = { kind: QUOTA_KIND, payloadVersion: 1, payload: {}, everyMs: QUOTA_EVERY_MS };
  const trim = async (what: string, key: string, root: string, kind: ItemKind): Promise<void> => {
    const maxBytes = await readServiceSetting<number>(settings.resolver, principal, key);
    const r: QuotaResult = await enforceQuota({ root, maxBytes, now, kind, inUse: inUseWorktrees });
    if (r.removed.length === 0 && !(r.stillOver && !stuck.has(root))) {
      if (!r.stillOver) stuck.delete(root);
      return;
    }
    if (r.stillOver) stuck.add(root);
    else stuck.delete(root);
    const detail = describeTrim(what, maxBytes, r);
    log.warn('quota.hit', { root: r.root, before: r.before, after: r.after, removed: r.removed.length });
    await record({ kind: 'system', event: 'quota-trimmed', detail });
  };
  // Retention by age (ADR-0009: logs 7 days, run folders 30). Run folders are user-visible records, so removing them is
  // said in Activity; rotated logs go quietly, one a day, so that is only logged.
  const trimByAge = async (what: string, key: string, root: string, kind: ItemKind, announce: boolean): Promise<void> => {
    const keepDays = await readServiceSetting<number>(settings.resolver, principal, key);
    const r = await enforceAge({ root, maxAgeMs: keepDays * 86_400_000, now, kind });
    if (r.removed.length === 0) return;
    log.info('retention.aged', { root: r.root, removed: r.removed.length, keepDays });
    if (announce) await record({ kind: 'system', event: 'quota-trimmed', detail: describeAgeTrim(what, keepDays, r.removed) });
  };
  const quotaJob = recurringHandler(
    quota,
    async () => {
      await trim('Worktrees', SERVICE_KEYS.worktreeQuotaBytes, worktreeRoot, 'folders');
      await trimByAge('Logs', SERVICE_KEYS.logsKeepDays, join(dataDir, 'logs'), 'files', false);
      await trim('Logs', SERVICE_KEYS.logsQuotaBytes, join(dataDir, 'logs'), 'files');
      await trimByAge('Run folders', SERVICE_KEYS.runsKeepDays, join(dataDir, 'runs'), 'runs', true);
      await trim('Run folders', SERVICE_KEYS.runsQuotaBytes, join(dataDir, 'runs'), 'runs');
    },
    now,
    { pausable: false },
  );
  return { handlers: [quotaJob], recurring: [quota], beforePass, niceLevel: () => nice };
};
