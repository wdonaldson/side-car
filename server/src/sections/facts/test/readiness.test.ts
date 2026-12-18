import type { Check, PolicyRequirement, PullRequestDetail, Reviewer, Vote } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { UNKNOWN_CAUSE_TEXT, readinessOf, type LineId, type Readiness, type ReadinessContext } from '../domain/readiness.js';

// F05 T006, @AC-F05-1.1: readiness over the case table of the plan (P3), both platforms. Fictional names. The rules: a platform
// requirement gates "ready"; what the platform did not say is unknown with its cause, never met; a known unmet line beats an unknown.

const T = Date.UTC(2026, 11, 17, 12);
const person = { platformUserId: 'U_author', login: 'sam', displayName: 'Sam', kind: 'person' as const };
const bot = { platformUserId: 'U_bot', login: 'build-bot', kind: 'bot' as const };

function pr(over: Partial<PullRequestDetail> = {}, ado = false): PullRequestDetail {
  return {
    prKey: (ado ? 'ado:dev.azure.com/contoso/Billing/ledger!7' : 'gh:github.com/acme/api#7') as PullRequestDetail['prKey'],
    platformId: 'p7', repo: ado ? 'Billing/ledger' : 'acme/api', number: 7, state: 'open', draft: false, title: 'A change', body: '', author: person,
    baseRef: 'main', headRef: 'topic', headSha: 'h2', createdAt: T - 1000, updatedAt: T, mergeable: 'mergeable', labels: [],
    reviewers: [], threads: [], votes: [], checks: [], policies: [], revisions: [{ revisionId: 'h2', kind: 'head-sha', sha: 'h2', pushedAt: T - 500, forcePush: false }],
    files: [], workItems: [], mergeRules: { state: 'read' }, ...over,
  };
}
const check = (name: string, state: Check['state'], required: boolean, over: Partial<Check> = {}): Check => ({ name, state, required, revisionId: 'h2', ...over });
const vote = (ref: string, value: Vote['value'], over: Partial<Vote> = {}): Vote => ({ reviewerRef: ref, value, platformValue: value, votedAt: T - 100, stale: false, ...over });
const policy = (kind: PolicyRequirement['kind'], over: Partial<PolicyRequirement> = {}): PolicyRequirement => ({ name: kind, kind, state: 'satisfied', blocking: true, ...over });
const minReviewers = (n: number, over: Partial<PolicyRequirement> = {}): PolicyRequirement => policy('min-reviewers', { approvalsRequired: n, ...over });
const line = (r: Readiness, id: LineId) => r.lines.find((l) => l.id === id);
const run = (d: PullRequestDetail, ctx?: ReadinessContext): Readiness => readinessOf(d, ctx);

describe('GitHub (plan P3 rows 1 to 12)', () => {
  it('1: required checks green, approvals met, no threads: ready', () => {
    const r = run(pr({ checks: [check('build', 'success', true), check('test', 'success', true)], policies: [minReviewers(1)], votes: [vote('R1', 'approved')] }));
    expect(r.state).toBe('ready');
    expect(r.blockers).toEqual([]);
    expect(line(r, 'checks')).toMatchObject({ state: 'met', text: '2 of 2 required passed' });
    expect(line(r, 'approvals')).toMatchObject({ state: 'met', counts: { have: 1, need: 1 } });
  });

  it('2: a failing required check is not met and the PR is not ready', () => {
    const r = run(pr({ checks: [check('build', 'failure', true), check('test', 'success', true)] }));
    expect(r.state).toBe('not-ready');
    expect(r.blockers).toEqual(['checks']);
    expect(line(r, 'checks')?.state).toBe('not-met');
  });

  it('3: a required check that has not reported is waiting, from the aggregate policy, and the PR is not ready', () => {
    const r = run(pr({ checks: [check('build', 'success', true)], policies: [policy('build', { name: 'Required status checks', state: 'pending' })] }));
    expect(line(r, 'checks')?.state).toBe('waiting');
    expect(r.state).toBe('not-ready');
    expect(r.blockers).toEqual(['checks']);
  });

  it('3b: a required check still running is waiting', () => {
    expect(line(run(pr({ checks: [check('build', 'pending', true), check('lint', 'success', true)] })), 'checks')).toMatchObject({ state: 'waiting', text: '1 of 2 required passed, the rest running' });
  });

  it('4: only an optional check failing: ready, and the optional check is listed apart and not required', () => {
    const r = run(pr({ checks: [check('build', 'success', true), check('coverage', 'failure', false)] }));
    expect(r.state).toBe('ready');
    expect(line(r, 'checks')?.checks).toEqual([
      { name: 'build', state: 'success', required: true },
      { name: 'coverage', state: 'failure', required: false },
    ]);
  });

  it('5: rules partly readable (the hidden half is unseen): a met line is unknown, an unmet line stands', () => {
    const partial = { state: 'partial' as const, cause: 'no-access' as const };
    const met = run(pr({ mergeRules: partial, checks: [check('build', 'success', true), check('docs', 'success', false)], policies: [minReviewers(1)], votes: [vote('R1', 'approved')] }));
    expect(line(met, 'checks')).toMatchObject({ state: 'unknown', cause: 'rules-unreadable' });
    expect(line(met, 'checks')?.checks?.find((c) => c.name === 'docs')?.required).toBe('unknown');
    expect(met.state).toBe('unknown');
    const unmet = run(pr({ mergeRules: partial, checks: [check('build', 'failure', true)] }));
    expect(unmet.state).toBe('not-ready');
  });

  it('6: rules unreadable and no ruleset: checks and approvals are unknown with the cause; the PR is unknown, never ready', () => {
    const r = run(pr({ mergeRules: { state: 'unreadable', cause: 'no-access' }, checks: [check('build', 'success', false)] }));
    expect(line(r, 'checks')).toMatchObject({ state: 'unknown', cause: 'rules-unreadable', text: 'not known which checks are required' });
    expect(line(r, 'approvals')).toMatchObject({ state: 'unknown', cause: 'rules-unreadable', counts: { have: 0, need: 'unknown' } });
    expect(r.state).toBe('unknown');
    expect(r.unknownBecause).toEqual(expect.arrayContaining([{ line: 'checks', cause: 'rules-unreadable' }, { line: 'approvals', cause: 'rules-unreadable' }]));
  });

  it('6b: a detail cached before the rules were read says "not read yet", not "nothing required"', () => {
    const old = pr();
    delete (old as { mergeRules?: unknown }).mergeRules;
    const r = run(old);
    expect(line(r, 'checks')).toMatchObject({ state: 'unknown', cause: 'rules-not-read' });
    expect(r.state).toBe('unknown');
  });

  it('7: rules read and nothing required: "none required" is met and the PR is ready', () => {
    const r = run(pr());
    expect(line(r, 'checks')).toMatchObject({ state: 'met', text: 'none required' });
    expect(line(r, 'approvals')).toMatchObject({ state: 'met', text: 'none required' });
    expect(r.state).toBe('ready');
  });

  it('8: a conflict is not met and not ready', () => {
    const r = run(pr({ mergeable: 'conflicting' }));
    expect(line(r, 'conflicts')?.state).toBe('not-met');
    expect(r.state).toBe('not-ready');
    expect(r.blockers).toEqual(['conflicts']);
  });

  it('9: mergeability not computed yet is unknown, and a known unmet line beats it', () => {
    const waiting = run(pr({ mergeable: 'unknown' }));
    expect(line(waiting, 'conflicts')).toMatchObject({ state: 'unknown', cause: 'not-computed' });
    expect(waiting.state).toBe('unknown');
    const failing = run(pr({ mergeable: 'unknown', checks: [check('build', 'failure', true)] }));
    expect(failing.state).toBe('not-ready');
    const absent = pr();
    delete (absent as { mergeable?: unknown }).mergeable;
    expect(line(run(absent), 'conflicts')?.state).toBe('unknown');
  });

  it('10: a draft is not ready, with its own line, and only a draft has the line', () => {
    const r = run(pr({ draft: true }));
    expect(line(r, 'draft')).toMatchObject({ state: 'not-met', gates: true });
    expect(r.state).toBe('not-ready');
    expect(line(run(pr()), 'draft')).toBeUndefined();
  });

  it('11: a standing change request is unmet where approvals are required, and does not block where none are', () => {
    const required = run(pr({ policies: [minReviewers(1)], votes: [vote('R1', 'approved'), vote('R2', 'changes-requested')] }));
    expect(line(required, 'approvals')).toMatchObject({ state: 'not-met', text: 'changes requested' });
    const notRequired = run(pr({ votes: [vote('R2', 'changes-requested')] }));
    expect(line(notRequired, 'approvals')?.state).toBe('met');
  });

  it('11b: a later vote replaces an earlier one by the same reviewer', () => {
    const r = run(pr({ policies: [minReviewers(1)], votes: [vote('R1', 'changes-requested', { votedAt: T - 300 }), vote('R1', 'approved', { votedAt: T - 100 })] }));
    expect(line(r, 'approvals')?.state).toBe('met');
  });

  it('12: an approval on an older commit counts when the branch keeps it, not when it dismisses it, and is unknown when that is not known', () => {
    const base = { policies: [minReviewers(1)], votes: [vote('R1', 'approved', { stale: true })] };
    expect(line(run(pr({ ...base, mergeRules: { state: 'read', staleApprovalsDismissed: false } })), 'approvals')).toMatchObject({ state: 'met', counts: { have: 1, need: 1 } });
    expect(line(run(pr({ ...base, mergeRules: { state: 'read', staleApprovalsDismissed: true } })), 'approvals')).toMatchObject({ state: 'not-met', counts: { have: 0, need: 1 } });
    expect(line(run(pr({ ...base, mergeRules: { state: 'read' } })), 'approvals')).toMatchObject({ state: 'unknown', cause: 'not-provided' });
  });

  it('counts only distinct reviewers, and never the author’s own approval unless the platform counts it', () => {
    const two = run(pr({ policies: [minReviewers(2)], votes: [vote('R1', 'approved'), vote('U_author', 'approved')] }));
    expect(line(two, 'approvals')).toMatchObject({ state: 'not-met', counts: { have: 1, need: 2 } });
    const counted = run(pr({ policies: [minReviewers(2, { authorCounts: true })], votes: [vote('R1', 'approved'), vote('U_author', 'approved')] }));
    expect(line(counted, 'approvals')?.state).toBe('met');
  });

  it('21: skipped and neutral required checks are met', () => {
    expect(line(run(pr({ checks: [check('a', 'skipped', true), check('b', 'neutral', true)] })), 'checks')?.state).toBe('met');
  });

  it('22: of several runs of one name the latest counts, and checks on an older head do not', () => {
    const rerun = run(pr({ checks: [check('build', 'failure', true, { completedAt: T - 400 }), check('build', 'success', true, { completedAt: T - 100 })] }));
    expect(line(rerun, 'checks')?.state).toBe('met');
    const older = run(pr({ checks: [check('build', 'failure', true, { revisionId: 'h1' }), check('build', 'success', true)] }));
    expect(line(older, 'checks')?.state).toBe('met');
  });

  it('23: when not every check was read, the checks line is unknown with its cause, never met and never "none required"', () => {
    const cut = { state: 'read' as const, checksComplete: false as const };
    const r = run(pr({ mergeRules: cut, checks: [check('build', 'success', true), check('lint', 'success', false)], policies: [minReviewers(1)], votes: [vote('R1', 'approved')] }));
    expect(line(r, 'checks')).toMatchObject({ state: 'unknown', cause: 'checks-truncated', text: 'not known whether every required check passed' });
    expect(line(r, 'checks')?.checks).toEqual([{ name: 'build', state: 'success', required: true }, { name: 'lint', state: 'success', required: 'unknown' }]);
    expect(r.state).toBe('unknown');
    expect(r.unknownBecause).toContainEqual({ line: 'checks', cause: 'checks-truncated' });
    expect(UNKNOWN_CAUSE_TEXT['checks-truncated']).toBe('not all checks were read');
    // Nothing required among the checks that were read is still not "none required".
    expect(line(run(pr({ mergeRules: cut, checks: [] })), 'checks')?.state).toBe('unknown');
    // What was seen and is unmet stands: a failing or running required check is known.
    expect(line(run(pr({ mergeRules: cut, checks: [check('build', 'failure', true)] })), 'checks')?.state).toBe('not-met');
    expect(line(run(pr({ mergeRules: cut, checks: [check('build', 'pending', true)] })), 'checks')?.state).toBe('waiting');
    // A read to the end says nothing of the sort.
    expect(line(run(pr({ checks: [check('build', 'success', true)] })), 'checks')?.state).toBe('met');
  });

  it('24: a branch that must be up to date: behind is not met, not behind is met, and when the platform did not say it is not known', () => {
    const must = { state: 'read' as const, upToDateRequired: true };
    expect(line(run(pr({ mergeRules: { ...must, behind: true } })), 'upToDate')).toMatchObject({ state: 'not-met', gates: true, text: 'the branch must be up to date and is behind its base' });
    expect(run(pr({ mergeRules: { ...must, behind: true } })).blockers).toContain('upToDate');
    expect(line(run(pr({ mergeRules: { ...must, behind: false } })), 'upToDate')).toMatchObject({ state: 'met', gates: true });
    expect(line(run(pr({ mergeRules: must })), 'upToDate')).toMatchObject({ state: 'unknown', cause: 'not-provided' });
    // Behind with nothing requiring an up to date branch is no line at all: GitHub merges it.
    expect(line(run(pr({ mergeRules: { state: 'read', upToDateRequired: false, behind: true } })), 'upToDate')).toBeUndefined();
  });

  it('counts review threads only, never issue comments, and says whether resolving them is required', () => {
    const issue = { platformId: 'i', kind: 'issue' as const, resolved: false, outdated: false, comments: [] };
    const review = { platformId: 'r', kind: 'review' as const, resolved: false, outdated: false, comments: [] };
    const resolved = { ...review, platformId: 'r2', resolved: true };
    const notRequired = run(pr({ threads: [issue, review, resolved] }));
    expect(line(notRequired, 'threads')).toMatchObject({ state: 'not-met', gates: false, text: '1 thread unresolved, does not block' });
    expect(notRequired.state).toBe('ready');
    const required = run(pr({ threads: [review], mergeRules: { state: 'read', threadResolutionRequired: true } }));
    expect(line(required, 'threads')).toMatchObject({ state: 'not-met', gates: true });
    expect(required.blockers).toEqual(['threads']);
    expect(line(run(pr({ threads: [issue] })), 'threads')?.state).toBe('met');
  });

  it('a branch that must be up to date adds a line it cannot judge yet, so the PR is unknown rather than ready', () => {
    const r = run(pr({ mergeRules: { state: 'read', upToDateRequired: true } }));
    expect(line(r, 'upToDate')).toMatchObject({ state: 'unknown', gates: true, cause: 'not-provided' });
    expect(r.state).toBe('unknown');
  });
});

describe('Azure DevOps (plan P3 rows 13 to 19)', () => {
  const ado = (over: Partial<PullRequestDetail> = {}) => pr({ author: { ...person, platformUserId: 'A_author' }, ...over }, true);

  it('13: minimum two reviewers with one approval is not met', () => {
    const r = run(ado({ policies: [minReviewers(2, { state: 'pending' })], votes: [vote('A1', 'approved')] }));
    expect(line(r, 'approvals')).toMatchObject({ state: 'not-met', counts: { have: 1, need: 2 }, text: '1 of 2' });
    expect(r.state).toBe('not-ready');
  });

  it('14: a required reviewer who has not approved is named, and the line is not met', () => {
    const reviewers: Reviewer[] = [{ reviewerRef: 'A_lee', kind: 'account', login: 'lee', required: true }];
    const r = run(ado({ reviewers, policies: [policy('required-reviewers', { state: 'pending', requiredPaths: ['/ledger/*'] })], votes: [vote('A1', 'approved')] }));
    expect(line(r, 'approvals')).toMatchObject({ state: 'not-met', reviewers: [{ name: 'lee', state: 'waiting' }] });
    const done = run(ado({ reviewers, policies: [policy('required-reviewers', { state: 'satisfied', requiredPaths: ['/ledger/*'] })], votes: [vote('A_lee', 'approved')] }));
    expect(line(done, 'approvals')).toMatchObject({ state: 'met', reviewers: [{ name: 'lee', state: 'approved' }] });
  });

  it('15: a non-blocking build policy failing is optional: ready, and listed as optional', () => {
    const r = run(ado({ policies: [policy('build', { name: 'Lint', state: 'failing', blocking: false })], checks: [check('Lint', 'failure', false), check('Build', 'success', true)] }));
    expect(r.state).toBe('ready');
    expect(line(r, 'checks')?.checks).toEqual([{ name: 'Build', state: 'success', required: true }, { name: 'Lint', state: 'failure', required: false }]);
  });

  it('a blocking build policy failing or running gates, from the policy even without a check row', () => {
    expect(run(ado({ policies: [policy('build', { state: 'failing' })] })).blockers).toEqual(['checks']);
    expect(line(run(ado({ policies: [policy('build', { state: 'pending' })] })), 'checks')?.state).toBe('waiting');
  });

  it('16: a blocking work-item policy with nothing linked gates; without the policy the line is informational', () => {
    const gated = run(ado({ policies: [policy('work-item', { state: 'failing' })] }));
    expect(line(gated, 'workItem')).toMatchObject({ state: 'not-met', gates: true, text: 'none linked, required by policy' });
    expect(gated.blockers).toEqual(['workItem']);
    const free = run(ado());
    expect(line(free, 'workItem')).toMatchObject({ state: 'not-met', gates: false });
    expect(free.state).toBe('ready');
  });

  it('17 and 18: active threads block with a comment policy and are shown as not blocking without one; any thread kind counts', () => {
    const general = { platformId: 't', kind: 'issue' as const, resolved: false, outdated: false, comments: [] };
    const blocking = run(ado({ threads: [general], policies: [policy('comments-resolved', { state: 'failing' })] }));
    expect(line(blocking, 'threads')).toMatchObject({ state: 'not-met', gates: true });
    expect(blocking.state).toBe('not-ready');
    const loose = run(ado({ threads: [general] }));
    expect(line(loose, 'threads')).toMatchObject({ state: 'not-met', gates: false, text: '1 thread unresolved, does not block' });
    expect(loose.state).toBe('ready');
  });

  it('19: policy evaluations that could not be read: checks and approvals unknown, the PR unknown', () => {
    const r = run(ado({ mergeRules: { state: 'unreadable', cause: 'failed' } }));
    expect(r.state).toBe('unknown');
    expect(r.unknownBecause.map((u) => u.line)).toEqual(expect.arrayContaining(['checks', 'approvals']));
  });

  it('a minimum-reviewers policy with no readable number follows the platform’s own evaluation and says the need is not known', () => {
    const r = run(ado({ policies: [policy('min-reviewers', { state: 'pending' })] }));
    expect(line(r, 'approvals')).toMatchObject({ state: 'not-met', counts: { have: 0, need: 'unknown' } });
    expect(line(run(ado({ policies: [policy('min-reviewers', { state: 'satisfied' })], votes: [vote('A1', 'approved')] })), 'approvals')).toMatchObject({ state: 'unknown' });
  });

  it('a waiting-for-author vote blocks where a minimum is required', () => {
    const r = run(ado({ policies: [minReviewers(1)], votes: [vote('A1', 'approved'), vote('A2', 'waiting')] }));
    expect(line(r, 'approvals')?.state).toBe('not-met');
  });
});

describe('the accountable human and what is untrusted', () => {
  it('20: an agent PR with nobody accountable is unmet and informational; unknown until F04 says', () => {
    const agent = pr({ author: bot });
    const none = run(agent, { accountableHuman: 'none' });
    expect(line(none, 'owner')).toMatchObject({ state: 'not-met', gates: false });
    expect(none.state).toBe('ready');
    expect(line(run(agent), 'owner')).toMatchObject({ state: 'unknown', cause: 'owner-not-known', gates: false });
    expect(run(agent).unknownBecause).toContainEqual({ line: 'owner', cause: 'owner-not-known' });
    expect(run(agent).state).toBe('ready');
    expect(line(run(agent, { accountableHuman: 'Riley' }), 'owner')).toMatchObject({ state: 'met', text: 'Riley' });
    expect(line(run(pr()), 'owner')).toMatchObject({ state: 'met', text: 'Sam' });
  });

  it('truncates long names and keeps them as plain text', () => {
    const long = `${'x'.repeat(300)}<script>`;
    const r = run(pr({ checks: [check(long, 'success', true)] }));
    const name = line(r, 'checks')?.checks?.[0]?.name ?? '';
    expect(name.length).toBe(120);
  });

  it('keeps the order of the lines, and puts a draft and an up-to-date line last', () => {
    const r = run(pr({ draft: true, mergeRules: { state: 'read', upToDateRequired: true } }));
    expect(r.lines.map((l) => l.id)).toEqual(['checks', 'approvals', 'threads', 'conflicts', 'owner', 'workItem', 'draft', 'upToDate']);
  });

  it('does not change its input', () => {
    const d = pr({ checks: [check('build', 'success', true)], votes: [vote('R1', 'approved')] });
    const before = JSON.stringify(d);
    run(d);
    expect(JSON.stringify(d)).toBe(before);
  });
});
