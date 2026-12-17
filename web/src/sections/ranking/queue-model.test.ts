import { QUEUE_VIEW_IDS, type QueueAi, type QueueItem } from '@prdash/shared';
import { describe, expect, it } from 'vitest';
import { ITEMS } from './queue-fixtures.js';
import { aiLine, aiSentence, authorLabel, countLabel, detailModel, hasFilters, hiddenDraftsLine, hours, sizeText, changedLines, hoursAgo, plusMinus, readParams, safeHref, toPlace, toQuery } from './queue-model.js';

// The Full queue screen's logic without React (F02 T011 to T013): what the address says, what is asked of the service, and
// the words a row and the details use. The words are the spec's: AI never "clean", a person reads the change.

const place = (params: Record<string, string> = {}) => ({ tab: 'queue', params });

describe('the address', () => {
  it('@AC-F02-3.1 opens on Waiting on me, and a search looks at every open PR instead', () => {
    expect(readParams(place()).view).toBe('mine');
    expect(readParams(place({ q: 'billing' })).view).toBe('all');
    expect(readParams(place({ q: 'billing', view: 'stale' })).view).toBe('stale');
  });

  it('@AC-F02-3.1 takes any view of the contract and ignores a name it does not know', () => {
    for (const id of QUEUE_VIEW_IDS) expect(readParams(place({ view: id })).view).toBe(id);
    expect(readParams(place({ view: 'nonsense' })).view).toBe('mine');
  });

  it('keeps the filters, the search and the selection', () => {
    expect(readParams(place({ source: 'ado', risk: 'high', who: 'agent', q: 'x', sel: 'gh:a#1' }))).toEqual({ view: 'all', q: 'x', source: 'ado', risk: 'high', who: 'agent', sel: 'gh:a#1' });
  });

  it('asks the service only for what is set and valid, and trims the search', () => {
    expect(toQuery(readParams(place()))).toEqual({ view: 'mine', limit: '500' });
    expect(toQuery(readParams(place({ source: 'ado', risk: 'high', who: 'agent', q: ' retry ' })))).toEqual({ view: 'all', q: 'retry', source: 'ado', risk: 'high', author: 'agent', limit: '500' });
    expect(toQuery(readParams(place({ source: 'bitbucket', risk: 'extreme', who: 'robot' })))).toEqual({ view: 'mine', limit: '500' });
  });

  it('says whether a filter is set', () => {
    expect(hasFilters(readParams(place()))).toBe(false);
    expect(hasFilters(readParams(place({ risk: 'low' })))).toBe(true);
    expect(hasFilters(readParams(place({ view: 'stale' })))).toBe(false);
  });

  it('writes the address back without the default view, or an empty value', () => {
    const f = readParams(place({ view: 'stale', source: 'ado' }));
    expect(toPlace(f, { sel: 'k' })).toEqual({ tab: 'queue', params: { view: 'stale', source: 'ado', sel: 'k' } });
    expect(toPlace(readParams(place()), { view: 'mine' })).toEqual({ tab: 'queue', params: {} });
    expect(toPlace(readParams(place({ q: 'a' })), { view: 'all' })).toEqual({ tab: 'queue', params: { q: 'a' } });
    expect(toPlace(f, { source: '' })).toEqual({ tab: 'queue', params: { view: 'stale' } });
  });
});

describe('the words', () => {
  it('@AC-F02-1.3 says the AI state in words, and never calls it clean', () => {
    expect(aiLine({ state: 'findings', high: 1, medium: 0, low: 2, raised: false })).toBe('AI: 1 high, 2 low');
    expect(aiLine({ state: 'none' })).toBe('AI: no findings');
    expect(aiLine({ state: 'not-run' })).toBe('AI: not run');
    expect(aiLine({ state: 'skipped', reason: 'Over the limit' })).toBe('AI: skipped');
    const all: QueueAi[] = [{ state: 'none' }, { state: 'not-run' }, { state: 'findings', high: 0, medium: 0, low: 0, raised: false }, { state: 'skipped', reason: 'Over the limit' }];
    for (const a of all) expect(`${aiLine(a)} ${aiSentence(a)}`.toLowerCase()).not.toContain('clean');
  });

  it('@AC-F02-1.3 "no findings" is worded as no approval and no sign of safety', () => {
    expect(aiSentence({ state: 'none' })).toMatch(/not approval/);
    expect(aiSentence({ state: 'none' })).toMatch(/not a sign the PR is safe/);
  });

  it('says a skipped review with its reason, and one that raised the PR', () => {
    expect(aiSentence({ state: 'skipped', reason: 'Over the 5,000 line limit' })).toContain('Over the 5,000 line limit');
    expect(aiSentence({ state: 'findings', high: 1, medium: 2, low: 0, raised: true })).toMatch(/raised this PR for you/);
    expect(aiSentence({ state: 'findings', high: 0, medium: 0, low: 1, raised: false })).toMatch(/1 low finding\b/);
  });

  it('names who wrote it and who directs it, or says there is no owner', () => {
    expect(authorLabel({ kind: 'human', name: 'Ana R.' })).toEqual({ name: 'Ana R.', note: 'human' });
    expect(authorLabel({ kind: 'agent', agent: 'Codex', directedBy: 'Ana R.' })).toEqual({ name: 'Codex', note: 'agent, directed by Ana R.' });
    expect(authorLabel({ kind: 'agent', agent: 'Codex' })).toEqual({ name: 'Codex', note: 'agent, no owner' });
  });

  it('formats waits, ages, counts and points', () => {
    expect(hours(5.4)).toBe('5h');
    expect(hours(72)).toBe('3d');
    const now = Date.UTC(2026, 11, 16, 12);
    expect(hoursAgo(now - 30 * 60_000, now)).toBe('less than an hour ago');
    expect(hoursAgo(now - 5 * 3_600_000, now)).toBe('5h ago');
    expect(countLabel(1, 1)).toBe('1 PR');
    expect(countLabel(3, 3)).toBe('3 PRs');
    expect(countLabel(2, 7)).toBe('2 of 7 PRs');
    expect(plusMinus(12)).toBe('+12');
    expect(plusMinus(-4)).toBe('−4');
    expect(plusMinus(0)).toBe('0');
  });

  it('shows a link only for a web address', () => {
    expect(safeHref('https://github.com/a/b/pull/1')).toBe('https://github.com/a/b/pull/1');
    expect(safeHref('javascript:alert(1)')).toBeUndefined();
    expect(safeHref('data:text/html,x')).toBeUndefined();
    expect(safeHref('http://plain.example')).toBeUndefined();
  });
});

describe('the details', () => {
  const item = (over: Partial<QueueItem> = {}): QueueItem => ({
    prKey: 'k', source: 'github', org: 'contoso', repo: 'contoso/web', number: 7, title: 'T', url: 'https://github.com/contoso/web/pull/7',
    author: { kind: 'agent', agent: 'Codex' }, waitHours: 30, p75Hours: 24, p75From: 'default', team: 'Web',
    size: { added: 700, deleted: 400, files: 9, budget: 1000 }, risk: 'high', riskFrom: 'src/auth/**', ai: { state: 'none' }, checks: 'fail',
    approvals: { have: 1, need: 2 }, openThreads: 2, conflict: true, newCommits: 0, repliesWaiting: 0, score: 40,
    factors: [{ label: 'Past p75', points: 30 }, { label: 'Large', points: -8 }, { label: 'Risk', points: 18 }], ...over,
  } as QueueItem);

  it('@AC-F02-2.1 lists every factor with its points and a total equal to the score', () => {
    const m = detailModel(item());
    expect(m.factors.map((f) => [f.label, f.points])).toEqual([['Past p75', '+30'], ['Large', '−8'], ['Risk', '+18']]);
    expect(m.total).toBe(40);
    expect(m.total).toBe(item().score);
  });

  it('@AC-F02-1.3 says each merge-readiness line as met or not, with its reason', () => {
    const m = detailModel(item());
    expect(m.readiness.map((r) => [r.label, r.ok])).toEqual([['Required checks', false], ['Approvals', false], ['Threads', false], ['Conflicts', false], ['Accountable human', false]]);
    expect(m.readiness.find((r) => r.label === 'Accountable human')?.text).toMatch(/assign one/);
    const ready = detailModel(item({ checks: 'pass', approvals: { have: 2, need: 2 }, openThreads: 0, conflict: false, author: { kind: 'human', name: 'Ana R.' } }));
    expect(ready.readiness.every((r) => r.ok)).toBe(true);
  });

  it('@AC-F02-1.3 says "unknown" for what the app does not know, and never calls it met', () => {
    const m = detailModel(item({ checks: 'none', approvals: { have: 1, need: 'unknown' }, conflict: 'unknown', author: { kind: 'agent', agent: 'build-bot', ownerUnknown: true }, risk: 'unknown', riskFrom: 'not assessed yet' }));
    expect(m.readiness.map((r) => [r.label, r.ok, r.text])).toEqual([
      ['Required checks', false, 'none reported'],
      ['Approvals', false, '1, how many are needed is unknown'],
      ['Threads', false, '2 unresolved'],
      ['Conflicts', false, 'the platform has not said'],
      ['Accountable human', false, 'not known yet'],
    ]);
  });

  it('@AC-F02-2.4 says the wait against p75 and notes the Global default when the team has none', () => {
    const w = detailModel(item()).wait;
    expect(w).toContain('Waiting 30h');
    expect(w).toContain("Web's p75 pickup time is 24h");
    expect(w).toContain('Global default');
    expect(w).toContain('Past p75 by 6h');
    expect(detailModel(item({ waitHours: 10, p75From: 'team' })).wait).not.toContain('Past p75');
  });

  it('names the size, over budget or not', () => {
    expect(detailModel(item()).sizeLine).toBe('+700 −400 in 9 files');
    expect(detailModel(item()).overBudget).toBe(true);
    expect(detailModel(item({ size: { added: 1, deleted: 0, files: 1, budget: 1000 } })).sizeLine).toBe('+1 −0 in 1 file');
  });
});

describe('the hidden-drafts line', () => {
  it('@AC-F02-1.5 says how many drafts are left out and where to show them, in the singular and the plural', () => {
    expect(hiddenDraftsLine(1)).toBe('1 draft PR hidden. Turn on Show draft PRs in Settings to list it.');
    expect(hiddenDraftsLine(3)).toBe('3 draft PRs hidden. Turn on Show draft PRs in Settings to list them.');
  });
});

describe('a size that is not known (#651)', () => {
  const item = (over: Pick<QueueItem, 'size'>): QueueItem => ({ ...ITEMS[0] as QueueItem, ...over });
  const noCounts = item({ size: { added: 'unknown', deleted: 'unknown', files: 3, budget: 10 } });
  it('says the size is not known with the files, is not 0 lines, and is not over any budget', () => {
    expect(sizeText(noCounts)).toBe('size not known, 3 files');
    expect(changedLines(noCounts)).toBeUndefined();
    expect(detailModel(noCounts).sizeLine).toBe('size not known, 3 files');
    expect(detailModel(noCounts).overBudget).toBe(false);
    expect(sizeText(item({ size: { added: 4, deleted: 1, files: 1, budget: 10 } }))).toBe('+4 −1 in 1 file');
    expect(changedLines(item({ size: { added: 4, deleted: 1, files: 1, budget: 10 } }))).toBe(5);
  });
});
