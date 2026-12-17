import type { AccountKind, AccountRef, Tri } from '@prdash/contracts';

// Who wrote a PR and who answers for it (F04 T007, AC-F04-1.1, AC-F04-2.1). Pure: the agent-detector criteria are evaluated by the
// engine and handed in, in the order of the criteria in force, so the resolution has no platform, store or clock in it. Nothing is
// ever "human" by default: an unknown stays unknown, which is what keeps an agent PR from being hidden by a missing fact (FR-004).

/** One enabled `agent-detector` criterion and what it said about this PR. `type` is the criterion's `then.type`; absent means `agent`. */
export interface DetectorResult {
  id: string;
  agent: string;
  confidence: number;
  type?: 'agent' | 'bot';
  result: Tri;
}

export type AuthorType = 'human' | 'bot' | 'agent' | 'unknown';

export interface AuthorTypeResult {
  type: AuthorType;
  /** Set only when a detector matched. */
  agentName?: string;
  /** The id of the detector that decided the name. */
  agentRule?: string;
  /** Every detector that matched, the deciding one first: the explanation lists them all. */
  matched: readonly string[];
  /** Detectors that could not be evaluated, so the explanation can say why a PR is not called human. */
  unevaluated: readonly string[];
}

/**
 * The author type of a PR. A matching detector decides: the highest confidence names the agent, and on a tie the earlier criterion
 * does. With no match, the PR is `human` only when the platform says the account is a person and every detector could be evaluated;
 * a bot or service account is `bot` (with no agent name); anything not known is `unknown`.
 */
export function resolveAuthorType(accountKind: AccountKind | undefined, detectors: readonly DetectorResult[]): AuthorTypeResult {
  const matched = detectors.filter((d) => d.result === true);
  const unevaluated = detectors.filter((d) => d.result === 'unknown').map((d) => d.id);
  // `reduce` keeps the first of equal confidences, which is the earlier criterion.
  const top = matched.reduce<DetectorResult | undefined>((best, d) => (best === undefined || d.confidence > best.confidence ? d : best), undefined);
  if (top !== undefined) {
    const order = [top, ...matched.filter((d) => d !== top)].map((d) => d.id);
    return { type: top.type ?? 'agent', agentName: top.agent, agentRule: top.id, matched: order, unevaluated };
  }
  const none = { matched: [], unevaluated } as const;
  if (unevaluated.length > 0 || accountKind === undefined) return { type: 'unknown', ...none };
  return { type: accountKind === 'person' ? 'human' : 'bot', ...none };
}

export type AccountableHuman =
  | { state: 'known'; ref: string }
  /** The PR is unowned: an agent PR no person answers for. */
  | { state: 'unowned' }
  | { state: 'unknown' };

export interface AccountableHumanInput {
  platform: 'github' | 'ado';
  /** What the platform says the author account is; undefined when it did not say. */
  accountKind: AccountKind | undefined;
  author: AccountRef;
  /** `undefined` when the assignees are not known (not read yet, or the platform has none); `[]` when the platform says there are none. */
  assignees: readonly AccountRef[] | undefined;
  /** The value of the fact for an account: the directory person id when it is linked to a person, else the platform account. */
  refOf: (account: AccountRef) => string;
}

const isPerson = (a: AccountRef): boolean => a.kind === 'person' && !a.login.endsWith('[bot]');

/**
 * The person who answers for an agent PR: the author when a person, otherwise the first assignee who is a person, otherwise none.
 * Unknown where a needed fact is. Azure DevOps has no assignee, so there the answer is the author or none (question 2); on GitHub an
 * assignee list that was not read is unknown, never "unowned".
 */
export function resolveAccountableHuman(i: AccountableHumanInput): AccountableHuman {
  if (i.accountKind === undefined) return { state: 'unknown' };
  if (i.accountKind === 'person') return { state: 'known', ref: i.refOf(i.author) };
  if (i.assignees === undefined) return i.platform === 'ado' ? { state: 'unowned' } : { state: 'unknown' };
  const person = i.assignees.find(isPerson);
  return person === undefined ? { state: 'unowned' } : { state: 'known', ref: i.refOf(person) };
}
