import { describe, expect, it } from 'vitest';
import type { Readiness, ReadinessLine } from '../../facts/index.js';
import { rowFromReadiness } from '../domain/readiness-row.js';

// F05 T008: the row's merge fields are read from the readiness, so the row cannot disagree with the checklist, the facts or the view.

const line = (over: Partial<ReadinessLine> & Pick<ReadinessLine, 'id'>): ReadinessLine => ({ state: 'met', gates: true, text: '', ...over });
const readiness = (...lines: ReadinessLine[]): Readiness => ({ state: 'ready', lines, blockers: [], unknownBecause: [] });
const all = (over: Partial<Record<ReadinessLine['id'], Partial<ReadinessLine>>> = {}): Readiness =>
  readiness(
    line({ id: 'checks', checks: [{ name: 'build', state: 'success', required: true }], ...over.checks }),
    line({ id: 'approvals', counts: { have: 1, need: 1 }, ...over.approvals }),
    line({ id: 'threads', open: 0, ...over.threads }),
    line({ id: 'conflicts', ...over.conflicts }),
  );

describe('the queue row from the readiness', () => {
  it('maps a ready PR', () => {
    expect(rowFromReadiness(all())).toEqual({ checks: 'pass', approvals: { have: 1, need: 1 }, openThreads: 0, conflict: false });
  });

  it('maps the checks line: failing, waiting, none required, and not known', () => {
    expect(rowFromReadiness(all({ checks: { state: 'not-met' } })).checks).toBe('fail');
    expect(rowFromReadiness(all({ checks: { state: 'waiting' } })).checks).toBe('running');
    expect(rowFromReadiness(all({ checks: { state: 'met', checks: [{ name: 'e2e', state: 'failure', required: false }] } })).checks).toBe('none');
    expect(rowFromReadiness(all({ checks: { state: 'unknown', cause: 'rules-unreadable' } })).checks).toBe('unknown');
  });

  it('keeps an unknown need and an unknown conflict unknown, never zero or false', () => {
    const r = rowFromReadiness(all({ approvals: { state: 'unknown', counts: { have: 2, need: 'unknown' } }, conflicts: { state: 'unknown' } }));
    expect(r.approvals).toEqual({ have: 2, need: 'unknown' });
    expect(r.conflict).toBe('unknown');
  });

  it('counts the open threads the readiness counted, and a conflict as true', () => {
    const r = rowFromReadiness(all({ threads: { state: 'not-met', open: 3 }, conflicts: { state: 'not-met' } }));
    expect([r.openThreads, r.conflict]).toEqual([3, true]);
  });
});
