import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BULK_PER_REPO, derivedScenarios, emptyOrg, largeQueue, main } from '../build-mock-repos.js';

const dir = fileURLToPath(new URL('../../mocks/scenarios/', import.meta.url));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const base = JSON.parse(readFileSync(`${dir}default.json`, 'utf8')) as Record<string, any>;

describe('build-mock-repos (T017)', () => {
  it('the committed derived scenarios are what the script writes', () => {
    expect(main(['--check'])).toBe(0);
  });

  it('empty-org keeps people, teams and repos, and has no PR on either platform', () => {
    const s = emptyOrg(base);
    expect(s['name']).toBe('empty-org');
    expect(s['users']).toEqual(base['users']);
    expect(s['repos'].map((r: { name: string }) => r.name)).toEqual(base['repos'].map((r: { name: string }) => r.name));
    expect(s['repos'].every((r: { prs?: unknown }) => r.prs === undefined)).toBe(true);
    expect(s['ado'].projects.flatMap((p: { repos: { prs?: unknown }[] }) => p.repos).every((r: { prs?: unknown }) => r.prs === undefined)).toBe(true);
    expect(s['engine'].scripts).toEqual([]);
  });

  it('large-queue adds the same number of PRs to every repo, with fresh numbers and branches, and leaves the rest alone', () => {
    const s = largeQueue(base);
    for (const [i, repo] of s['repos'].entries()) {
      const before = base['repos'][i].prs.length;
      expect(repo.prs).toHaveLength(before + BULK_PER_REPO);
      const numbers = repo.prs.map((p: { number: number }) => p.number);
      expect(new Set(numbers).size).toBe(numbers.length);
      const heads = repo.prs.map((p: { headRef: string }) => p.headRef);
      expect(new Set(heads).size).toBe(heads.length);
    }
    const ids = s['ado'].projects.flatMap((p: { repos: { prs: { id: number }[] }[] }) => p.repos.flatMap((r) => r.prs.map((x) => x.id)));
    expect(new Set(ids).size).toBe(ids.length);
    expect(s['tokens']).toEqual(base['tokens']);
  });

  it('is deterministic, and does not touch the file it reads from', () => {
    const before = JSON.stringify(base);
    expect(JSON.stringify(derivedScenarios(base))).toBe(JSON.stringify(derivedScenarios(base)));
    expect(JSON.stringify(base)).toBe(before);
  });

  it('keeps authors from reviewing their own PR: no request names the author', () => {
    const s = largeQueue(base);
    for (const repo of s['repos']) for (const p of repo.prs) expect(p.requestedReviewers ?? []).not.toContain(p.author);
  });
});
