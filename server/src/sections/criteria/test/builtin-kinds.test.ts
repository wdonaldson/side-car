import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Criterion, FactSnapshot, PrKey, Principal, Tri, Ulid } from '@prdash/contracts';
import { criterionProblems } from '@prdash/contracts/kits/extension-shapes';
import { describe, expect, it } from 'vitest';
import { createCriteriaEngine, floors } from '../index.js';
import { GLOBAL, snap } from './helpers.js';
import { compile, evaluate } from './internal.js';

// F17 T017 (AC-F17-1.1): the nine built-in `urgency` criteria and the five `auto-review` rules, as data, proven at the seam: each is
// evaluated over a snapshot through the engine (`evaluate(kind, snapshot)`, `user AND floor`), and each passes the extension kit's
// criterion check. Routing F03's Critical list and F10's trigger through the engine are those features' tasks, recorded in their plans.

const builtin = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../../packs/builtin.json', import.meta.url)), 'utf8')) as { criteria: Criterion[] };
const PR = 'gh:github.com/acme/api#1' as PrKey;
const me: Principal = { id: '01KITKITKITKITKITKITKITKIT' as Ulid, kind: 'local' };
const H = 3_600_000;

const snapshot = (facts: Record<string, unknown>): FactSnapshot => ({ ...snap(facts), prKey: PR, principal: me, scope: GLOBAL, now: 0 }) as unknown as FactSnapshot;
const engine = createCriteriaEngine({ criteria: () => builtin.criteria });
const byId = (id: string): Criterion => {
  const c = builtin.criteria.find((x) => x.id === id);
  if (c === undefined) throw new Error(`the pack has no ${id}`);
  return c;
};
/** One criterion's answer, whether it is on or off by default (an off one is turned on here: it is the rule that is under test). */
const answer = (id: string, facts: Record<string, unknown>): Tri => engine.compile({ ...byId(id), enabled: true }, GLOBAL).eval(snapshot(facts));

const urgency = builtin.criteria.filter((c) => c.kind === 'urgency');
const autoReview = builtin.criteria.filter((c) => c.kind === 'auto-review');

describe('the shape of the built-in urgency and auto-review criteria', () => {
  it('has nine urgency criteria (three off) and five auto-review rules (one off), each valid by the extension kit and by the engine', () => {
    expect(urgency.map((c) => c.id)).toHaveLength(9);
    expect(urgency.filter((c) => !c.enabled).map((c) => c.id)).toEqual(['urgency.re-requested-or-nudged', 'urgency.last-required-approval', 'urgency.unowned-agent-pr-closing']);
    expect(autoReview).toHaveLength(5);
    expect(autoReview.filter((c) => !c.enabled).map((c) => c.id)).toEqual(['autoreview.everything-in-chosen-repos']);
    for (const c of [...urgency, ...autoReview]) {
      expect(criterionProblems(c), c.id).toEqual([]);
      expect(() => engine.compile({ ...c, enabled: true }, GLOBAL), c.id).not.toThrow();
    }
  });

  it('evaluates exactly the enabled ones of each kind through the engine', async () => {
    const s = snapshot({});
    expect((await engine.evaluate('urgency', s)).map((r) => r.id).sort()).toEqual(urgency.filter((c) => c.enabled).map((c) => c.id).sort());
    expect((await engine.evaluate('auto-review', s)).map((r) => r.id).sort()).toEqual(autoReview.filter((c) => c.enabled).map((c) => c.id).sort());
  });
});

describe('each urgency criterion says true, false or unknown from the facts, and sets only an urgency', () => {
  const cases: { id: string; yes: Record<string, unknown>[]; no: Record<string, unknown>; unknown: Record<string, unknown> }[] = [
    { id: 'urgency.incident', yes: [{ 'workItem.isIncident': true }, { 'workItem.isIncident': false, 'workItem.priority': 2 }], no: { 'workItem.isIncident': false, 'workItem.priority': 3 }, unknown: {} },
    { id: 'urgency.release-branch', yes: [{ baseBranch: 'release/1.4' }, { baseBranch: 'hotfix/login' }], no: { baseBranch: 'main' }, unknown: {} },
    { id: 'urgency.high-severity-on-high-risk', yes: [{ 'risk.tier': 'high', 'ai.highestSeverity': 'high' }], no: { 'risk.tier': 'low', 'ai.highestSeverity': 'unknown' }, unknown: { 'risk.tier': 'high' } },
    { id: 'urgency.blocks-other-prs', yes: [{ 'relations.blocksCount': 2 }], no: { 'relations.blocksCount': 0 }, unknown: {} },
    { id: 'urgency.waiting-on-you', yes: [{ 'reviewers.viewerRequested': true, 'wait.onViewer': 30 * H }], no: { 'reviewers.viewerRequested': true, 'wait.onViewer': H }, unknown: { 'reviewers.viewerRequested': true } },
    { id: 'urgency.re-requested-or-nudged', yes: [{ 'reviewers.rerequestCount': 2 }, { 'reviewers.rerequestCount': 0, 'reviewers.nudgeCount': 3 }], no: { 'reviewers.rerequestCount': 1, 'reviewers.nudgeCount': 0 }, unknown: {} },
    { id: 'urgency.last-required-approval', yes: [{ 'approvals.viewerIsLastRequired': true, 'approvals.required': 2 }], no: { 'approvals.viewerIsLastRequired': true, 'approvals.required': 1 }, unknown: { 'approvals.required': 2 } },
    {
      id: 'urgency.approved-but-blocked',
      yes: [{ 'author.isViewer': true, 'approvals.remaining': 0, 'readiness.conflict': true }, { 'author.isViewer': true, 'approvals.remaining': 0, 'readiness.conflict': false, 'checks.required': 'failing' }],
      no: { 'author.isViewer': true, 'approvals.remaining': 1, 'readiness.conflict': true },
      unknown: { 'author.isViewer': true, 'approvals.remaining': 0 },
    },
    { id: 'urgency.unowned-agent-pr-closing', yes: [{ 'author.type': 'agent', 'author.accountableHuman': '', 'autoClose.in': 3 * H }], no: { 'author.type': 'agent', 'author.accountableHuman': 'Riley Quinn', 'autoClose.in': 3 * H }, unknown: { 'author.type': 'agent', 'author.accountableHuman': '' } },
  ];

  it('covers every built-in urgency criterion', () => {
    expect(cases.map((c) => c.id).sort()).toEqual(urgency.map((c) => c.id).sort());
  });

  for (const c of cases) {
    it(`${c.id}: matches what it says, does not match the rest, and is unknown when it cannot tell`, () => {
      for (const facts of c.yes) expect(answer(c.id, facts), JSON.stringify(facts)).toBe(true);
      expect(answer(c.id, c.no)).toBe(false);
      expect(answer(c.id, c.unknown)).toBe('unknown');
      expect(Object.keys(byId(c.id).then ?? {})).toEqual(['urgency']);
    });
  }

  it('the parameters change the answer: a lower priority limit, other release branches, more days of waiting', () => {
    // A scope's override of a parameter, through the compiler directly (the engine caches by id, version and scope).
    const withParams = (id: string, params: Record<string, unknown>, facts: Record<string, unknown>): Tri => evaluate(compile(byId(id), GLOBAL, { params }), snapshot(facts));
    expect(withParams('urgency.incident', { maxPriority: 1 }, { 'workItem.isIncident': false, 'workItem.priority': 2 })).toBe(false);
    expect(withParams('urgency.release-branch', { branches: ['rc/*'] }, { baseBranch: 'release/1.4' })).toBe(false);
    expect(withParams('urgency.release-branch', { branches: ['rc/*'] }, { baseBranch: 'rc/9' })).toBe(true);
    expect(withParams('urgency.waiting-on-you', { days: 5 }, { 'reviewers.viewerRequested': true, 'wait.onViewer': 30 * H })).toBe(false);
  });
});

describe('each auto-review rule only queues a run, on its events, and never on a backfill', () => {
  const on = (c: Criterion): string[] => [...((c as unknown as { on?: string[] }).on ?? [])];

  it('is bound to change events, queues only a review with backfill off, and carries nothing that writes', () => {
    for (const c of autoReview) {
      expect(on(c), c.id).not.toHaveLength(0);
      expect(Object.keys(c.then ?? {}), c.id).toEqual(['review', 'backfill']);
      expect(c.then?.['backfill'], c.id).toBe(false);
    }
  });

  const fires = (event: string, facts: Record<string, unknown>): string[] =>
    autoReview.filter((c) => c.enabled && on(c).includes(event) && engine.compile(c, GLOBAL).eval(snapshot({ 'event.backfill': false, ...facts })) === true).map((c) => c.id).sort();

  it('review.requested starts a review only when it asks me', () => {
    expect(fires('review.requested', { 'reviewers.viewerRequested': true })).toEqual(['autoreview.review-requests-to-me']);
    expect(fires('review.requested', { 'reviewers.viewerRequested': false })).toEqual([]);
    expect(fires('pr.opened', { 'reviewers.viewerRequested': true })).toEqual([]);
  });

  it('pr.opened and pr.pushed start the agent-in-my-team, fast-path and re-review rules from their facts', () => {
    expect(fires('pr.opened', { 'author.type': 'agent', 'author.team': 'Billing', 'fastPath.eligible': false })).toEqual([]);
    expect(fires('pr.pushed', { 'fastPath.eligible': true })).toEqual(['autoreview.low-risk-fast-path']);
    expect(fires('pr.pushed', { 'ai.state': 'findings' })).toEqual(['autoreview.re-review-on-push']);
    expect(fires('pr.opened', { 'ai.state': 'findings' })).toEqual([]);
    expect(fires('pr.pushed', { 'ai.state': 'not-run', 'fastPath.eligible': false })).toEqual([]);
  });

  it('the rule that is off by default starts nothing until it is turned on and given repos', () => {
    const rule = byId('autoreview.everything-in-chosen-repos');
    expect(rule.enabled).toBe(false);
    expect(engine.compile({ ...rule, enabled: true }, GLOBAL).eval(snapshot({ repo: 'acme/api', 'event.backfill': false }))).toBe(false);
  });

  it('a backfill event starts no run, whatever else holds; an unknown or missing backfill state starts none either (the floor is applied after the match)', () => {
    // A rule with no backfill test of its own: the floor alone refuses it.
    const bare = { ...byId('autoreview.review-requests-to-me'), when: { fact: 'reviewers.viewerRequested', op: 'eq', value: true } } as Criterion;
    const run = (facts: Record<string, unknown>): Tri => engine.compile(bare, GLOBAL).eval(snapshot(facts));
    expect(run({ 'reviewers.viewerRequested': true, 'event.backfill': false })).toBe(true);
    expect(run({ 'reviewers.viewerRequested': true, 'event.backfill': true })).toBe(false);
    expect(run({ 'reviewers.viewerRequested': true, 'event.backfill': 'unknown' })).toBe(false);
    expect(run({ 'reviewers.viewerRequested': true })).toBe(false);
    // The pack's own rules say it too: with backfill, none of them starts a run.
    for (const c of autoReview) expect(engine.compile({ ...c, enabled: true }, GLOBAL).eval(snapshot({ 'event.backfill': true })), c.id).not.toBe(true);
    expect(floors().find((f) => f.kind === 'auto-review')?.text).toMatch(/only queues a run/);
  });

  it('a rule that tries to post, or to turn backfill on, is refused by the extension kit and the engine', () => {
    const rule = byId('autoreview.review-requests-to-me');
    const post = { ...rule, then: { ...rule.then, post: true } } as Criterion;
    const backfill = { ...rule, then: { ...rule.then, backfill: true } } as Criterion;
    expect(criterionProblems(post).join('\n')).toMatch(/post/);
    expect(criterionProblems(backfill).join('\n')).toMatch(/backfill/);
    expect(engine.validate(post).length).toBeGreaterThan(0);
    expect(engine.validate(backfill).length).toBeGreaterThan(0);
  });
});
