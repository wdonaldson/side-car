/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ageLabel, changedLines, MOCK_NOW, MOCK_PRS, MOCK_ME, MOCK_USERS, stateOf } from './mock-prs.js';

interface ScenarioPr {
  number: number;
  title: string;
  author: string;
  createdAt: string;
  labels?: string[];
  requestedReviewers?: string[];
  requestedTeams?: string[];
  draft?: boolean;
  merged?: boolean;
  files: { filename: string; additions: number; deletions: number }[];
}
interface Scenario {
  now: string;
  tokens: { login: string }[];
  users: { login: string; name: string }[];
  repos: { org: string; name: string; prs: ScenarioPr[] }[];
}

const scenario = JSON.parse(readFileSync(new URL('../../../../mocks/scenarios/default.json', import.meta.url), 'utf8')) as Scenario;
const all = scenario.repos.flatMap((r) => r.prs.map((p) => ({ repo: `${r.org}/${r.name}`, ...p })));

describe('story data follows the mock scenario', () => {
  it('uses the scenario clock and a user that has a token', () => {
    expect(MOCK_NOW).toBe(scenario.now);
    expect(scenario.tokens.map((t) => t.login)).toContain(MOCK_ME);
  });

  it.each(MOCK_PRS.map((p) => [`${p.repo}#${p.number}`, p] as const))('%s matches the scenario file', (_name, pr) => {
    const real = all.find((p) => p.repo === pr.repo && p.number === pr.number);
    expect(real, 'the scenario has this PR').toBeDefined();
    expect(pr.title).toBe(real?.title);
    expect(pr.author).toBe(real?.author);
    expect(pr.createdAt).toBe(real?.createdAt);
    expect(pr.labels).toEqual(real?.labels ?? []);
    expect(pr.requestedReviewers).toEqual(real?.requestedReviewers ?? []);
    expect(pr.requestedTeams).toEqual(real?.requestedTeams ?? []);
    expect(pr.draft).toBe(real?.draft ?? false);
    expect(pr.merged).toBe(real?.merged ?? false);
    expect(pr.files).toEqual(real?.files.map(({ filename, additions, deletions }) => ({ filename, additions, deletions })));
  });

  it('names every author the scenario names', () => {
    for (const pr of MOCK_PRS) {
      expect(MOCK_USERS[pr.author]).toBe(scenario.users.find((u) => u.login === pr.author)?.name);
    }
  });
});

describe('card helpers', () => {
  it('ages are relative to the scenario clock', () => {
    expect(ageLabel('2026-03-02T06:00:00Z')).toBe('4h');
    expect(ageLabel('2026-02-24T09:12:00Z')).toBe('6d');
  });

  it('states', () => {
    const by = (n: number) => MOCK_PRS.find((p) => p.number === n && p.repo.endsWith(n === 58 ? 'billing-api' : 'web-app'));
    expect(stateOf(by(101) as never)).toBe('Needs your review');
    expect(stateOf(by(102) as never)).toBe('Draft');
    expect(stateOf(by(103) as never)).toBe('Needs review');
    expect(stateOf(by(58) as never)).toBe('Merged');
  });

  it('adds up changed lines', () => {
    expect(changedLines(MOCK_PRS[0] as never)).toEqual({ additions: 120, deletions: 9 });
  });
});
