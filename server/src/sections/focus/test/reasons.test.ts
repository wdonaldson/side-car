import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { focusReasonContract } from '@prdash/contracts/kits/ranking-and-focus';
import type { FactSnapshot, MatchedCriterion, PrKey, Ulid } from '@prdash/contracts';
import { FocusReasonEntry } from '@prdash/shared';
import { Value } from '@sinclair/typebox/value';
import { describe, expect, it } from 'vitest';
import type { FocusCandidate } from '../domain/candidates.js';
import { FOCUS_REASONS, mentionedReason, ownerReason, raisedReason, requestedReason, yoursReason, clip } from '../domain/reasons/index.js';
import type { ReasonContext } from '../domain/reasons/index.js';

// T008, AC-F03-6.1, 6.8 and 6.9 and FR-021: each reason builds its card block from a match and a snapshot, and says "unknown"
// where a part is not known. Fictional data.

/** A snapshot over named facts; any fact not named is `unknown`, as the engine sees a fact no provider has. */
const snapshotOf = (facts: Record<string, unknown> = {}): FactSnapshot => ({
  prKey: 'github:contoso/payments#101' as PrKey, principal: { id: 'me' as Ulid, kind: 'local' }, scope: { level: 'global', key: 'global' }, now: 1_000,
  get: (fact) => (fact in facts ? facts[fact] : 'unknown'),
});

const record = (over: Partial<FocusCandidate> = {}): FocusCandidate => ({
  prKey: 'github:contoso/payments#101', source: 'github', org: 'contoso', repo: 'contoso/payments', number: 101, title: 'Retry the ledger write', url: 'https://github.example/contoso/payments/pull/101',
  author: { kind: 'human', name: 'Riley Quinn' }, waitHours: 5, p75Hours: 24, p75From: 'team', size: { added: 10, deleted: 2, files: 1, budget: 400 }, risk: 'low', riskFrom: 'docs/**',
  ai: { state: 'not-run' }, checks: 'pass', approvals: { have: 0, need: 1 }, openThreads: 0, conflict: false, newCommits: 0, repliesWaiting: 0, score: 10, factors: [],
  facts: { requestedMe: true, requestedTeam: false, lastPushAt: 0, mentionsMe: false, authoredByMe: false }, ...over,
});
const matched = (id: string, label = id): MatchedCriterion[] => [{ id, version: 1, label }];
const ctx = (over: Partial<ReasonContext> = {}): ReasonContext => ({ record: record(), snapshot: snapshotOf({}), matched: matched('view.focus.x'), extras: {}, ...over });
const valid = (b: unknown): boolean => Value.Check(FocusReasonEntry, b);

describe('every reason', () => {
  it('is registered once, in tile order, with a section named focus.<id>', () => {
    expect(FOCUS_REASONS.map((r) => r.id)).toEqual(['requested', 'raised', 'owner', 'mentioned', 'yours']);
    expect(FOCUS_REASONS.map((r) => r.order)).toEqual([1, 2, 3, 4, 5]);
    expect(FOCUS_REASONS.map((r) => r.section)).toEqual(['focus.requested', 'focus.raised', 'focus.owner', 'focus.mentioned', 'focus.yours']);
  });

  it('builds a block that passes the API schema, with nothing known and with everything known', () => {
    for (const r of FOCUS_REASONS) expect(valid(r.block(ctx())), `${r.id} with nothing`).toBe(true);
    const full = ctx({
      extras: {
        requested: { by: 'Sam Lee', at: 5, via: 'payments team' }, finding: { severity: 'high', file: 'a.ts', line: 3, text: 'No back-off.', model: 'mock-engine', ageHours: 2, more: 1 },
        owner: { rule: 'CODEOWNERS line 4', pattern: 'ledger/**', via: 'codeowners', ownedFiles: 3 }, mention: { excerpt: 'Please look', author: 'Sam Lee', ageHours: 1, location: 'a.ts:3', threadId: 'T1' },
        waiting: [{ author: 'Sam Lee', excerpt: 'Add a test' }],
      },
    });
    for (const r of FOCUS_REASONS) expect(valid(r.block(full)), `${r.id} with everything`).toBe(true);
  });

  it('never offers Approve, and always offers Review (AC-F03-6.1)', () => {
    for (const r of FOCUS_REASONS) {
      const kinds = r.block(ctx()).actions.map((a) => a.kind) as string[];
      expect(kinds).toContain('review');
      expect(kinds).not.toContain('approve');
    }
  });

  it('explains itself without deciding membership: nothing matched, nothing applies', () => {
    for (const r of FOCUS_REASONS) {
      expect(r.applies(snapshotOf({}), [])).toBeNull();
      expect(r.applies(snapshotOf({}), matched('view.focus.x'))).toMatchObject({ card: r.tag });
    }
  });

  it('keeps a long excerpt inside its ceiling, ending in an ellipsis', () => {
    expect(clip('x'.repeat(500), 280)).toHaveLength(280);
    expect(clip('x'.repeat(500), 280).endsWith('…')).toBe(true);
    const long = 'y'.repeat(1000);
    const b = mentionedReason.block(ctx({ extras: { mention: { excerpt: long, threadId: 'T' } } }));
    expect(valid(b)).toBe(true);
  });
});

describe('requested', () => {
  it('shows who, when and via', () => {
    expect(requestedReason.block(ctx({ extras: { requested: { by: 'Sam Lee', at: 5, via: 'payments team' } } })).detail).toEqual({ by: 'Sam Lee', at: 5, via: 'payments team' });
  });
  it('writes "unknown" for a requester or time the port did not give, and adds no via', () => {
    expect(requestedReason.block(ctx()).detail).toEqual({ by: 'unknown', at: 'unknown' });
  });
  it('names the first matched criterion', () => {
    expect(requestedReason.block(ctx({ matched: matched('view.focus.requested') })).criterionId).toBe('view.focus.requested');
  });
});

describe('raised', () => {
  it('shows the top finding, as text, with its model and age and how many more', () => {
    const b = raisedReason.block(ctx({ extras: { finding: { severity: 'high', file: 'ledger/write.ts', line: 41, text: '<b>No back-off</b>', model: 'mock-engine', ageHours: 2, more: 3 } } }));
    expect(b.detail).toEqual({ severity: 'high', file: 'ledger/write.ts', line: 41, text: '<b>No back-off</b>', model: 'mock-engine', ageHours: 2, more: 3 });
  });
  it('writes "unknown" for the model and age when the findings store did not say', () => {
    const b = raisedReason.block(ctx({ extras: { finding: { severity: 'low', file: 'a.ts', text: 't', more: 0 } } }));
    expect(b.detail).toMatchObject({ model: 'unknown', ageHours: 'unknown' });
  });
  it('says the finding is not available rather than inventing one', () => {
    expect(raisedReason.block(ctx()).detail).toMatchObject({ text: 'The finding is not available yet.', file: 'unknown' });
  });
});

describe('owner', () => {
  it('shows the rule, the pattern, via and the owned files', () => {
    expect(ownerReason.block(ctx({ extras: { owner: { rule: 'ADO policy "Payments"', pattern: '/ledger/*', via: 'path-policy', ownedFiles: 4 } } })).detail).toEqual({ rule: 'ADO policy "Payments"', pattern: '/ledger/*', via: 'path-policy', ownedFiles: 4 });
  });
  it('writes "unknown" for the number of owned files when the matcher gave none, never zero', () => {
    expect(ownerReason.block(ctx({ extras: { owner: { rule: 'r', pattern: 'p', via: 'codeowners' } } })).detail).toMatchObject({ ownedFiles: 'unknown' });
  });
});

describe('mentioned', () => {
  it('shows the comment, author, age, location and thread, and offers Reply disabled with its reason', () => {
    const b = mentionedReason.block(ctx({ extras: { mention: { excerpt: 'Could you look?', author: 'Sam Lee', ageHours: 1.5, location: 'a.ts:3', threadId: 'T1' } } }));
    expect(b.detail).toEqual({ excerpt: 'Could you look?', author: 'Sam Lee', ageHours: 1.5, location: 'a.ts:3', threadId: 'T1' });
    expect(b.actions).toContainEqual({ kind: 'reply', label: 'Reply', disabled: 'arrives with replying' });
  });
  it('writes "unknown" for an author, age or place the port did not give', () => {
    expect(mentionedReason.block(ctx({ extras: { mention: { excerpt: 'hi', threadId: 'T' } } })).detail).toMatchObject({ author: 'unknown', ageHours: 'unknown', location: 'unknown' });
  });
});

describe('yours', () => {
  const snap = (facts: Record<string, unknown>): FactSnapshot => snapshotOf(facts);
  const kinds = (c: ReasonContext): string[] => yoursReason.block(c).actions.map((a) => a.kind);

  it('shows each matched need as a pill, and at most two waiting comments', () => {
    const b = yoursReason.block(ctx({
      matched: [{ id: 'view.focus.yours-conflict', version: 1, label: 'Conflict' }, { id: 'view.focus.yours-checks', version: 1, label: 'Checks failing' }],
      extras: { waiting: [{ author: 'A', excerpt: '1' }, { author: 'B', excerpt: '2' }, { author: 'C', excerpt: '3' }] },
    }));
    expect(b.detail).toMatchObject({ needs: [{ criterionId: 'view.focus.yours-conflict', label: 'Conflict' }, { criterionId: 'view.focus.yours-checks', label: 'Checks failing' }] });
    expect((b.detail as { waiting: unknown[] }).waiting).toHaveLength(2);
  });

  it('offers Merge where the platform says the PR can merge, and Auto-merge where it says it cannot (AC-F03-4.2)', () => {
    expect(kinds(ctx({ snapshot: snap({ 'readiness.mergeable': true }) }))).toContain('merge');
    expect(kinds(ctx({ snapshot: snap({ 'readiness.mergeable': true }) }))).not.toContain('auto-merge');
    const cannot = ctx({ snapshot: snap({ 'readiness.mergeable': false }) });
    expect(kinds(cannot)).toContain('auto-merge');
    expect(kinds(cannot)).not.toContain('merge');
  });

  it('offers neither where the app does not know whether it can merge, and says so', () => {
    const c = ctx({ snapshot: snap({ 'readiness.mergeable': 'unknown' }) });
    expect(kinds(c)).not.toContain('merge');
    expect(kinds(c)).not.toContain('auto-merge');
    expect(yoursReason.block(c).detail).toMatchObject({ canMerge: 'unknown' });
    expect(yoursReason.block(ctx({ snapshot: snap({}) })).detail).toMatchObject({ canMerge: 'unknown', autoMergeOn: 'unknown' });
  });

  it('uses each platform’s own word, and disables every posting action with its reason', () => {
    const ado = yoursReason.block(ctx({ record: record({ source: 'ado' }), snapshot: snap({ 'readiness.mergeable': true }) }));
    expect(ado.actions.find((a) => a.kind === 'merge')).toEqual({ kind: 'merge', label: 'Complete', disabled: 'arrives with actions' });
    expect(ado.detail).toMatchObject({ platformWord: 'Complete' });
    const gh = yoursReason.block(ctx({ snapshot: snap({ 'readiness.mergeable': false }) }));
    expect(gh.actions.find((a) => a.kind === 'auto-merge')).toMatchObject({ label: 'Auto-merge', disabled: 'arrives with actions' });
  });

  it('offers Re-run checks only when the checks failed', () => {
    expect(kinds(ctx({ record: record({ checks: 'fail' }) }))).toContain('rerun-checks');
    expect(kinds(ctx())).not.toContain('rerun-checks');
  });
});

describe('the contract kit, over each reason', () => {
  for (const r of FOCUS_REASONS) {
    focusReasonContract(r.id, () => ({ reason: r, snapshots: [snapshotOf({}), snapshotOf({ 'readiness.mergeable': true })] }));
  }
});

describe('what a reason may not import or read', () => {
  const dir = fileURLToPath(new URL('../domain/reasons/', import.meta.url));
  const files = readdirSync(dir).filter((f) => f.endsWith('.ts'));
  const source = files.map((f) => [f, readFileSync(`${dir}${f}`, 'utf8')] as const);

  it('imports nothing from actions, connectors or agent-runner', () => {
    expect(files.length).toBeGreaterThanOrEqual(7);
    for (const [f, text] of source) expect(text, f).not.toMatch(/from '[^']*\/(actions|connectors|agent-runner)(\/|')/);
  });

  it('reads no ai.* fact, so the AI can never hide, snooze or hold a PR (principle II)', () => {
    for (const [f, text] of source) expect(text, f).not.toMatch(/get\('ai\.|boolFact\([^)]*'ai\./);
  });
});
