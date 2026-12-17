import type { AccountRef } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { resolveAccountableHuman, resolveAuthorType, type DetectorResult } from '../domain/provenance.js';

// F04 T007 (AC-F04-1.1, AC-F04-2.1): who wrote a PR and who answers for it, as pure tables. No platform, no engine.

const det = (id: string, agent: string, confidence: number, result: DetectorResult['result'], type?: 'agent' | 'bot'): DetectorResult =>
  ({ id, agent, confidence, result, ...(type === undefined ? {} : { type }) });
const acct = (login: string, kind: AccountRef['kind'] = 'person'): AccountRef => ({ platformUserId: `U_${login}`, login, kind });
const refOf = (a: AccountRef): string => `acct:${a.platformUserId}`;

describe('author type', () => {
  it.each([
    ['a matching detector names the agent and the rule', 'person', [det('d.claude', 'claude', 0.9, true), det('d.codex', 'codex', 0.8, false)], { type: 'agent', agentName: 'claude', agentRule: 'd.claude' }],
    ['the higher confidence decides between two matches', 'person', [det('d.branch', 'codex', 0.6, true), det('d.trailer', 'claude', 0.95, true)], { type: 'agent', agentName: 'claude', agentRule: 'd.trailer' }],
    ['a tie goes to the earlier criterion', 'person', [det('d.a', 'claude', 0.9, true), det('d.b', 'codex', 0.9, true)], { type: 'agent', agentName: 'claude', agentRule: 'd.a' }],
    ['a detector typed bot makes the PR a bot PR, still named', 'bot', [det('d.dependabot', 'dependabot', 0.99, true, 'bot')], { type: 'bot', agentName: 'dependabot', agentRule: 'd.dependabot' }],
    ['a match wins even when another detector could not be evaluated', 'person', [det('d.a', 'claude', 0.5, true), det('d.b', 'codex', 0.9, 'unknown')], { type: 'agent', agentName: 'claude', agentRule: 'd.a' }],
    ['a person with no match is human', 'person', [det('d.a', 'claude', 0.9, false)], { type: 'human' }],
    ['a person with no detector enabled is human', 'person', [], { type: 'human' }],
    ['a service account with no match is a bot, with no agent name', 'service', [det('d.a', 'claude', 0.9, false)], { type: 'bot' }],
    ['a bot account with no match is a bot', 'bot', [], { type: 'bot' }],
    ['a detector that could not be evaluated keeps a person from being called human', 'person', [det('d.a', 'claude', 0.9, false), det('d.b', 'codex', 0.9, 'unknown')], { type: 'unknown' }],
    ['an unknown account kind is never human', undefined, [det('d.a', 'claude', 0.9, false)], { type: 'unknown' }],
    ['an unknown account kind with no detector is unknown', undefined, [], { type: 'unknown' }],
  ] as const)('%s', (_name, kind, detectors, expected) => {
    expect(resolveAuthorType(kind, detectors)).toMatchObject(expected);
    const got = resolveAuthorType(kind, detectors);
    if (expected.type === 'human' || expected.type === 'unknown' || !('agentName' in expected)) expect(got.agentName).toBeUndefined();
  });

  it('lists every rule that matched, the decisive one first, for the explanation', () => {
    const r = resolveAuthorType('person', [det('d.a', 'codex', 0.6, true), det('d.b', 'claude', 0.95, true), det('d.c', 'x', 1, false), det('d.d', 'y', 1, 'unknown')]);
    expect(r.matched).toEqual(['d.b', 'd.a']);
    expect(r.unevaluated).toEqual(['d.d']);
  });
});

describe('the accountable human of an agent PR', () => {
  const author = (kind: AccountRef['kind'] = 'person') => acct('dev', kind);
  it.each([
    ['the author when a person', 'github', 'person', [], { state: 'known', ref: 'acct:U_dev' }],
    ['the author when a person on Azure DevOps, which has no assignees', 'ado', 'person', undefined, { state: 'known', ref: 'acct:U_dev' }],
    ['the first assignee who is a person when the author is a bot', 'github', 'bot', [acct('team-bot', 'bot'), acct('ann'), acct('bob')], { state: 'known', ref: 'acct:U_ann' }],
    ['an assignee whose login ends [bot] is not a person', 'github', 'bot', [acct('ci[bot]'), acct('bob')], { state: 'known', ref: 'acct:U_bob' }],
    ['a service account author with a person assignee', 'github', 'service', [acct('ann')], { state: 'known', ref: 'acct:U_ann' }],
    ['unowned when assignees are known and none is a person', 'github', 'bot', [acct('x', 'bot'), acct('y', 'service')], { state: 'unowned' }],
    ['unowned when assignees are known and there are none', 'github', 'bot', [], { state: 'unowned' }],
    ['unknown on GitHub when the assignees were not read', 'github', 'bot', undefined, { state: 'unknown' }],
    ['unowned on Azure DevOps, which has no assignee (question 2)', 'ado', 'bot', undefined, { state: 'unowned' }],
    ['unknown when the author account kind is not known, whatever the assignees', 'github', undefined, [acct('ann')], { state: 'unknown' }],
  ] as const)('%s', (_name, platform, kind, assignees, expected) => {
    expect(resolveAccountableHuman({ platform, accountKind: kind, author: author(kind ?? 'person'), assignees, refOf })).toEqual(expected);
  });

  it('uses the ref the caller gives, so a directory person id can stand for the account', () => {
    const r = resolveAccountableHuman({ platform: 'github', accountKind: 'person', author: acct('dev'), assignees: [], refOf: () => 'p-1' });
    expect(r).toEqual({ state: 'known', ref: 'p-1' });
  });
});
