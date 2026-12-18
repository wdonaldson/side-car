import type { Principal, Ulid } from '@prdash/contracts';
import { QueueItem, QUEUE_VIEW_IDS } from '@prdash/shared';
import { Value } from '@sinclair/typebox/value';
import { describe, expect, it } from 'vitest';
import { DEV_QUEUE_PRINCIPAL, createFixtureQueuePort, type QueueRecord } from '../index.js';
import { membership, selectQueue } from './views-support.js';

// The fixture adapter (F02 T003): development and e2e only. 50 fictional PRs that cover every case the queue has to show.

const NOW = Date.UTC(2026, 11, 16, 12, 0, 0);
const me: Principal = { id: 'me' as Ulid, kind: 'local' };
const load = (now = NOW): Promise<readonly QueueRecord[]> => createFixtureQueuePort(now).list(me);
const page = (rows: readonly QueueRecord[], view: (typeof QUEUE_VIEW_IDS)[number]) => selectQueue(rows, { view, limit: '500' }).items;

describe('the fixture', () => {
  it('has 50 PRs across three GitHub organisations and two Azure DevOps projects, each a valid QueueItem', async () => {
    const all = await load();
    expect(all).toHaveLength(50);
    expect(new Set(all.filter((r) => r.source === 'github').map((r) => r.org)).size).toBe(3);
    expect(new Set(all.filter((r) => r.source === 'ado').map((r) => r.org)).size).toBe(2);
    expect(new Set(all.map((r) => r.prKey)).size).toBe(50);
    for (const r of all) {
      const { facts, files, searchText, ...item } = r;
      void searchText;
      void files;
      void facts;
      expect(membership(r).length, r.prKey).toBeGreaterThan(0);
      expect(Value.Check(QueueItem, item), `${r.prKey}: ${[...Value.Errors(QueueItem, item)].map((e) => `${e.path} ${e.message}`).join('; ')}`).toBe(true);
    }
  });

  it('carries signals whose points sum to its score, for every PR', async () => {
    for (const r of await load()) expect(r.factors.reduce((sum, f) => sum + f.points, 0), r.prKey).toBe(r.score);
  });

  it('shows every AI state and never calls one "clean"; a skipped review says why', async () => {
    const all = await load();
    expect([...new Set(all.map((r) => r.ai.state))].sort()).toEqual(['findings', 'none', 'not-run', 'skipped']);
    for (const r of all) {
      if (r.ai.state === 'skipped') expect(r.ai.reason.length, r.prKey).toBeGreaterThan(0);
      expect(JSON.stringify(r.ai).toLowerCase(), r.prKey).not.toContain('clean');
    }
  });

  it('has agent PRs with a directing human and agent PRs with none', async () => {
    const agents = (await load()).flatMap((r) => (r.author.kind === 'agent' ? [r.author] : []));
    expect(agents.some((a) => a.directedBy !== undefined)).toBe(true);
    expect(agents.some((a) => a.directedBy === undefined)).toBe(true);
  });

  it('has PRs over their size budget, PRs past their p75, and a PR in a team with no p75 of its own', async () => {
    const all = await load();
    expect(all.some((r) => Number(r.size.added) + Number(r.size.deleted) > r.size.budget)).toBe(true);
    expect(all.some((r) => r.waitHours > r.p75Hours)).toBe(true);
    expect(all.some((r) => r.waitHours <= r.p75Hours)).toBe(true);
    const defaulted = all.filter((r) => r.p75From === 'default');
    expect(defaulted.length).toBeGreaterThan(0);
    expect(defaulted.every((r) => r.team !== undefined)).toBe(true);
  });

  it('puts a PR in a view only when it is what the view says', async () => {
    const all = await load();
    for (const i of page(all, 'stale')) expect(i.waitHours, i.prKey).toBeGreaterThan(i.p75Hours);
    for (const i of page(all, 'unowned')) expect(i.author.kind === 'agent' && i.author.directedBy === undefined, i.prKey).toBe(true);
    for (const i of page(all, 'big')) expect(Number(i.size.added) + Number(i.size.deleted), i.prKey).toBeGreaterThan(i.size.budget);
    for (const i of page(all, 'ready')) expect([i.checks, i.openThreads, i.conflict, typeof i.approvals.need === 'number' && i.approvals.have >= i.approvals.need], i.prKey).toEqual(['pass', 0, false, true]);
    for (const i of page(all, 'gh')) expect(i.source).toBe('github');
    for (const i of page(all, 'ado')) expect(i.source).toBe('ado');
    for (const i of page(all, 'agent')) expect(i.author.kind).toBe('agent');
    for (const i of page(all, 'raised')) expect(i.ai.state === 'findings' && i.ai.raised, i.prKey).toBe(true);
    expect(page(all, 'all')).toHaveLength(50);
    for (const id of ['mine', 'stale', 'unowned', 'big', 'ready', 'raised', 'convo', 'fast', 'team', 'authored'] as const) expect(page(all, id).length, id).toBeGreaterThan(0);
  });

  it('@AC-F05-1.1 every row carries a readiness, and Ready to merge is exactly the rows whose readiness is ready (FR-009, SC-002, T026)', async () => {
    const all = await load();
    expect(all.every((r) => r.readiness !== undefined)).toBe(true);
    const readyRows = all.filter((r) => r.readiness?.state === 'ready').map((r) => r.prKey).sort();
    expect(readyRows.length).toBeGreaterThan(0);
    const view = selectQueue(all, { view: 'ready', limit: '500' });
    expect(view.items.map((i) => i.prKey).sort()).toEqual(readyRows);
    expect(view.views.find((v) => v.id === 'ready')?.count).toBe(readyRows.length);
    // The row's own merge fields say what its readiness says.
    for (const r of all) {
      const gating = r.readiness?.lines.filter((l) => l.gates) ?? [];
      expect(r.readiness?.state === 'ready', r.prKey).toBe(gating.every((l) => l.state === 'met'));
      expect(r.checks === 'pass', r.prKey).toBe(gating.find((l) => l.id === 'checks')?.state === 'met');
      expect(r.openThreads === 0, r.prKey).toBe(gating.find((l) => l.id === 'threads')?.state === 'met');
      expect(r.conflict === false, r.prKey).toBe(gating.find((l) => l.id === 'conflicts')?.state === 'met');
    }
  });

  it('@AC-F05-1.1 a row the server has no readiness for is not ready to merge: its row fields are never worked into one (FR-009, FR-017, T026)', async () => {
    const [first] = await load();
    const { readiness: _dropped, ...bare } = first as QueueRecord;
    void _dropped;
    // Everything else qualifies, and it is still not in Ready to merge.
    const everythingElse: QueueRecord = { ...bare, checks: 'pass', approvals: { have: 2, need: 1 }, openThreads: 0, conflict: false };
    expect(selectQueue([everythingElse], { view: 'ready', limit: '500' }).items).toEqual([]);
  });

  it('AI findings add priority but never lower a risk tier: a raised PR keeps the tier its path rule gave', async () => {
    const raised = (await load()).filter((r) => r.ai.state === 'findings' && r.ai.raised);
    expect(raised.length).toBeGreaterThan(0);
    for (const r of raised) expect(r.riskFrom, r.prKey).not.toBe('');
  });

  it('is relative to the clock it is given, and a caller cannot change it by editing what it got', async () => {
    const ranAt = (rows: readonly QueueRecord[]) => rows.map((r) => (r.ai.state === 'findings' || r.ai.state === 'none' ? r.ai.ranAt : undefined)).find((t) => t !== undefined) ?? 0;
    expect(ranAt(await load(NOW + 3_600_000)) - ranAt(await load(NOW))).toBe(3_600_000);
    const port = createFixtureQueuePort(NOW);
    const first = await port.list(me);
    (first[0] as { title: string }).title = 'edited';
    expect((await port.list(me))[0]?.title).not.toBe('edited');
  });

  it('answers the same for any user: it is one fictional person\'s queue', async () => {
    const port = createFixtureQueuePort(NOW);
    expect(await port.list(DEV_QUEUE_PRINCIPAL)).toEqual(await port.list(me));
  });

  it('names no local path and no email address', async () => {
    const text = JSON.stringify(await load());
    expect(text).not.toContain('/Users/');
    expect(text).not.toContain('@');
  });
});
