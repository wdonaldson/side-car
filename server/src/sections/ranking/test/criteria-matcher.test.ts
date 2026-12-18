import { describe, expect, it } from 'vitest';
import type { Criterion, Principal } from '@prdash/contracts';
import { QUEUE_VIEW_ALIASES } from '@prdash/shared';
import { createCriteriaEngine, loadBuiltinPack, traceLines } from '../../criteria/index.js';
import { createCriteriaMatcher, createFixtureQueuePort, createViewSetFactory, type QueueReadPort, type QueueRecord } from '../index.js';
import { selectQueue } from './views-support.js';

// F17 T024 (AC-F17-2.1, AC-F17-2.2): a draft criterion judged over the queue's PRs, with the facts the queue's views read. It joins and
// leaves are the difference from the criterion in force; an unknown is unknown in every trace and never a miss; nothing is written.

const NOW = Date.UTC(2026, 11, 16, 12, 0, 0);
const who: Principal = { id: 'u' as never, kind: 'local' };
const SCOPE = { level: 'global', key: 'global' } as never;
const pack = loadBuiltinPack();
const port = createFixtureQueuePort(NOW);
const engine = createCriteriaEngine();
const matcher = (showDrafts = false, from: QueueReadPort = port) => createCriteriaMatcher({ engine, now: () => NOW, port: from, inForce: async () => pack.criteria, showDrafts: async () => showDrafts });
const compile = (c: Criterion) => engine.compile(c, SCOPE);
const rows = async (): Promise<QueueRecord[]> => [...(await port.list(who))];
const draftOf = (over: Partial<Criterion>): Criterion => ({ ...(pack.criteria.find((c) => c.id === 'view.waiting-on-me') as Criterion), ...over });

describe('the preview of a draft', () => {
  it('@AC-F17-2.2 a draft equal to the criterion in force joins and leaves nobody, and its count is the queue view\'s', async () => {
    const stored = pack.criteria.find((c) => c.id === 'view.waiting-on-me') as Criterion;
    const report = await matcher().preview(who, compile(stored), compile(stored), 50);
    expect(report.joined).toBe(0);
    expect(report.left).toBe(0);
    expect(report.was).toBe(report.matching);
    const all = await rows();
    const alias = Object.entries(QUEUE_VIEW_ALIASES).find(([, id]) => id === stored.id)?.[0] as string;
    expect(report.matching).toBe(selectQueue(all, { view: alias as never, limit: '500' }).items.length);
    expect(report.considered).toBe(all.filter((r) => r.draft !== true).length);
  });

  it('@AC-F17-2.2 a narrower draft makes PRs leave and a wider one makes them join, each with a trace saying why', async () => {
    const all = (await rows()).filter((r) => r.draft !== true);
    const small = draftOf({ id: 'view.custom.small', when: { fact: 'size.linesChanged', op: 'lte', value: 10 } });
    const wide = { ...small, when: { fact: 'size.linesChanged', op: 'lte', value: 100_000 } } as Criterion;
    const narrow = await matcher().preview(who, compile(small), undefined, 50);
    expect(narrow.was).toBe(0); // a new criterion: nothing matched before
    expect(narrow.joined).toBe(narrow.matching);
    const widened = await matcher().preview(who, compile(wide), compile(small), 50);
    expect(widened.was).toBe(narrow.matching);
    const knownSize = all.filter((r) => r.size.added !== 'unknown' && r.size.deleted !== 'unknown').length;
    expect(widened.matching).toBe(knownSize);
    expect(widened.joined).toBe(knownSize - narrow.matching);
    expect(widened.left).toBe(0);
    for (const j of widened.joins) {
      expect(j.now).toBe(true);
      expect(j.before).toBe(false);
      const lines = traceLines(j.trace);
      expect(lines[0]?.result).toBe('true');
      expect(lines.map((l) => l.text).join(' ')).toMatch(/changed lines/i);
    }
    // The other way: the criterion in force is the wide one, so the PRs the narrow draft drops are the ones that leave.
    const back = await matcher().preview(who, compile(small), compile(wide), 50);
    expect(back.left).toBe(knownSize - narrow.matching);
    expect(back.joined).toBe(0);
    for (const l of back.leaves) expect(l.before).toBe(true);
  });

  it('@AC-F17-2.2 a PR whose size the platform does not give is unknown for a size rule: left out and counted, never a miss', async () => {
    const all = (await rows()).filter((r) => r.draft !== true);
    const hidden = all.slice(0, 3).map((r) => ({ ...r, size: { ...r.size, added: 'unknown' as const, deleted: 'unknown' as const } }));
    const from: QueueReadPort = { list: async () => [...hidden, ...all.slice(3)] };
    const draft = draftOf({ id: 'view.custom.small', when: { fact: 'size.linesChanged', op: 'lte', value: 100_000 } });
    const report = await matcher(false, from).preview(who, compile(draft), undefined, 50);
    expect(report.unknown).toBe(3);
    expect(report.matching).toBe(all.length - 3);
    expect(report.joins.some((j) => j.now === 'unknown')).toBe(false);
    // Against a criterion in force that matched them, they leave as unknown, and the trace says unknown, not that it was too big.
    const was = draftOf({ id: 'view.custom.small', when: { not: { fact: 'size.linesChanged', op: 'gt', value: 100_000 } } });
    const after = await matcher(false, from).preview(who, compile(draft), compile(was), 50);
    expect(after.left).toBe(0);
    const trace = traceLines((await matcher(false, from).explain(who, compile(draft), hidden[0]?.prKey as string))?.trace as never);
    expect(trace[0]?.result).toBe('unknown');
    // The verdict is the point: unknown, never false. (The cause text comes from the engine, which does not yet know which facts the queue fills.)
    expect(trace.map((l) => l.text).join(' ')).toMatch(/unknown/);
  });

  it('a draft with the id and version of the criterion in force neither serves it nor is served as it', async () => {
    const stored = pack.criteria.find((c) => c.id === 'view.waiting-on-me') as Criterion;
    const before = (await matcher().preview(who, compile(stored), undefined, 50)).matching;
    const draft = { ...stored, when: { fact: 'isDraft', op: 'eq', value: true } } as Criterion; // same id, same version
    const asDraft = (await matcher(true).preview(who, compile(draft), undefined, 50)).matching;
    expect(asDraft).not.toBe(before);
    expect((await matcher().preview(who, compile(stored), undefined, 50)).matching).toBe(before);
    expect(compile(stored)).not.toBe(compile(draft));
  });

  it('@AC-F17-2.2 a fact nothing fills yet is unknown in every trace and the PR is not matched, never false', async () => {
    const stored = pack.criteria.find((c) => c.id === 'view.waiting-on-me') as Criterion;
    const draft = draftOf({ when: { fact: 'ai.highestSeverity', op: 'eq', value: 'high' } });
    const report = await matcher().preview(who, compile(draft), compile(stored), 50);
    expect(report.matching).toBe(0);
    expect(report.unknown).toBe(report.considered);
    expect(report.joined).toBe(0);
    // Everything the criterion in force matched leaves, and the trace says the fact is not available, not that the PR failed it.
    expect(report.left).toBe(report.was);
    expect(report.leaves.length).toBeGreaterThan(0);
    for (const l of report.leaves) {
      expect(l.now).toBe('unknown');
      const lines = traceLines(l.trace);
      expect(lines.every((x) => x.result === 'unknown')).toBe(true);
      expect(lines.map((x) => x.text).join(' ')).toMatch(/not available yet/);
    }
  });

  it('@AC-F17-2.1 a fact the queue supplies but has no value for says it is not known for this PR, not that it is not available yet', async () => {
    // The first PR has no size (a platform that does not give it): the queue still supplies the fact, it just has no value here.
    const [first, ...rest] = await rows();
    const blind = { ...(first as QueueRecord), size: { ...(first as QueueRecord).size, added: 'unknown', deleted: 'unknown' } } as QueueRecord;
    const m = matcher(false, { list: async () => [blind, ...rest] });
    const small = draftOf({ id: 'view.custom.small', when: { fact: 'size.linesChanged', op: 'lte', value: 50 } });
    expect(m.supplied?.has('size.linesChanged')).toBe(true);
    const told = await m.explain(who, engine.compile(small, SCOPE, { supplied: m.supplied as ReadonlySet<string> }), blind.prKey);
    expect(told?.result).toBe('unknown');
    expect(traceLines(told?.trace as never).map((l) => l.text).join(' ')).toMatch(/changed lines is not known for this PR/);
    // Without the set the engine alone cannot tell the queue supplies it.
    const alone = await m.explain(who, compile(small), blind.prKey);
    expect(alone?.result).toBe('unknown');
    expect(traceLines(alone?.trace as never).map((l) => l.text).join(' ')).toMatch(/changed lines is not available yet/);
    // A fact nothing supplies is still "not available yet".
    expect(m.supplied?.has('ai.highestSeverity')).toBe(false);
  });

  it('cuts the lists at the limit and says how many there are, ranked best first', async () => {
    const draft = draftOf({ id: 'view.custom.big', when: { fact: 'size.linesChanged', op: 'lte', value: 100_000 } });
    const report = await matcher().preview(who, compile(draft), undefined, 3);
    expect(report.joins).toHaveLength(3);
    expect(report.joined).toBeGreaterThan(3);
    const all = await rows();
    const ranks = report.joins.map((j) => (all.find((r) => r.prKey === j.prKey) as QueueRecord).score);
    expect(ranks).toEqual([...ranks].sort((a, b) => b - a));
  });

  it('leaves drafts out as the queue does, and takes them in when the queue does', async () => {
    const draft = draftOf({ id: 'view.custom.all', when: { fact: 'isDraft', op: 'eq', value: true } });
    expect((await matcher(false).preview(who, compile(draft), undefined, 50)).matching).toBe(0);
    const withDrafts = await matcher(true).preview(who, compile(draft), undefined, 50);
    expect(withDrafts.matching).toBe((await rows()).filter((r) => r.draft === true).length);
  });

  it('reads the derived facts as the queue does: a view over the fast path facts equals the fast path view', async () => {
    const make = createViewSetFactory({ engine, now: () => NOW });
    const set = make(who, pack.criteria);
    const all = (await rows()).filter((r) => r.draft !== true);
    const onFast = all.filter((r) => set.verdicts(r).get('fast') === true).length;
    expect(onFast).toBeGreaterThan(0);
    const draft = draftOf({ id: 'view.custom.fast', when: { fact: 'fastPath.eligible', op: 'eq', value: true } });
    expect((await matcher().preview(who, compile(draft), undefined, 50)).matching).toBe(onFast);
  });
});

describe('the explanation of one PR', () => {
  it('@AC-F17-2.1 says each condition with the PR\'s value, and answers undefined for a PR that is not the reader\'s', async () => {
    const stored = pack.criteria.find((c) => c.id === 'view.waiting-on-me') as Criterion;
    const one = (await rows()).find((r) => r.draft !== true) as QueueRecord;
    const answer = await matcher().explain(who, compile(stored), one.prKey);
    expect(answer?.trace.node).toBeDefined();
    expect(traceLines(answer?.trace as never).length).toBeGreaterThan(0);
    expect(await matcher().explain(who, compile(stored), 'gh:github.com/nobody/none#1')).toBeUndefined();
  });

  it('@AC-F17-2.1 a floor decides a guarded kind and shows as its own node', async () => {
    const fast = pack.criteria.find((c) => c.kind === 'fast-path') as Criterion;
    const one = (await rows()).find((r) => r.draft !== true) as QueueRecord;
    const answer = await matcher().explain(who, compile(fast), one.prKey);
    expect(traceLines(answer?.trace as never).some((l) => l.floor !== undefined)).toBe(true);
  });
});
