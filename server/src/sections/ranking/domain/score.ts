import type { QueueAi, QueueAuthor, QueueFactor, QueueItem } from '@prdash/shared';
import type { RankingWeights } from './weights.js';

/**
 * The scorer (F02 T006, AC-F02-2.1): a pure function from what is known about a PR and the weights in force to a score
 * and the factors it is made of. `score` is defined as the sum of the points of its factors, so the breakdown the user
 * reads adds up by construction. Nothing here reads a setting, a clock or the database: the caller resolves the weights
 * (`readRankingSettings`) and the inputs.
 *
 * Each signal is a fraction of its weight, rounded to whole points; a signal that contributes nothing gives no factor.
 * The score is not clamped: a failing, oversized PR can go below zero. The AI signal can only add (principle II), and
 * the scorer takes and returns no risk tier.
 */

export interface ScoreInputs {
  /** How long it has waited on this reviewer, and the p75 it is held to (the team's, or the Global default: AC-F02-2.4). */
  waitHours: number;
  p75Hours: number;
  p75From: 'team' | 'default';
  /** PRs stacked on top of this one, which wait for it. */
  stackedBehind: number;
  /** The user is a required reviewer or a code owner of something it changes. */
  requiredReviewer: boolean;
  /** Threads waiting on the user. */
  repliesWaiting: number | 'unknown';
  checks: 'pass' | 'fail' | 'running' | 'none' | 'unknown';
  size: { added: number | 'unknown'; deleted: number | 'unknown'; budget: number };
  author: QueueAuthor;
  ai: QueueAi;
  /** Commits pushed since the user last reviewed. */
  newCommits: number | 'unknown';
}

/** One line of the breakdown. */
export interface ScoreFactor {
  /** `unknown` is the one row that says which inputs were not known and so not scored. */
  signal: keyof RankingWeights | 'unknown';
  label: string;
  points: number;
}

export interface Scored {
  score: number;
  factors: ScoreFactor[];
}

/** The nine signals, in the order the breakdown lists them. */
export const SIGNALS = ['age', 'blocking', 'requiredReviewer', 'repliesWaiting', 'checks', 'sizePenalty', 'unownedAgent', 'ai', 'newCommits'] as const satisfies ReadonlyArray<keyof RankingWeights>;

type Signal = (inputs: ScoreInputs, weight: number) => { label: string; points: number } | undefined;

const AGE_CAP = 2;
const BLOCKING_CAP = 3;
const REPLIES_CAP = 2;
const FAILING_CHECKS = 4;
const SEVERITY = { high: 1, medium: 0.6, low: 0.3 } as const;

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
const hours = (h: number): string => `${Math.round(h)}h`;
/** Changed lines, or `undefined` when the platform gave no counts: a size that is not known is never over a budget. */
const lines = (s: ScoreInputs['size']): number | undefined => (s.added === 'unknown' || s.deleted === 'unknown' ? undefined : s.added + s.deleted);

const SIGNAL: Record<(typeof SIGNALS)[number], Signal> = {
  age: (i, w) => {
    if (!(i.waitHours > i.p75Hours) || i.p75Hours <= 0) return undefined;
    const where = i.p75From === 'team' ? `${hours(i.p75Hours)}` : `the default ${hours(i.p75Hours)}`;
    return { label: `Past p75 wait (${hours(i.waitHours)} vs ${where})`, points: w * Math.min(i.waitHours / i.p75Hours, AGE_CAP) };
  },
  blocking: (i, w) => (i.stackedBehind > 0 ? { label: `Blocks ${plural(i.stackedBehind, 'stacked PR', 'stacked PRs')}`, points: w * Math.min(i.stackedBehind, BLOCKING_CAP) } : undefined),
  requiredReviewer: (i, w) => (i.requiredReviewer ? { label: 'You are a required reviewer or code owner', points: w } : undefined),
  repliesWaiting: (i, w) => (typeof i.repliesWaiting === 'number' && i.repliesWaiting > 0 ? { label: `${plural(i.repliesWaiting, 'reply', 'replies')} waiting on you`, points: w * Math.min(i.repliesWaiting, REPLIES_CAP) } : undefined),
  checks: (i, w) =>
    i.checks === 'none' || i.checks === 'unknown' ? undefined : i.checks === 'pass' ? { label: 'Checks green', points: w } : i.checks === 'running' ? { label: 'Checks still running', points: -w } : { label: 'Failing checks: not reviewable yet', points: -FAILING_CHECKS * w },
  sizePenalty: (i, w) => {
    const n = lines(i.size);
    return n !== undefined && n > i.size.budget ? { label: `Over the size budget (${n.toLocaleString('en-US')} lines)`, points: -w } : undefined;
  },
  unownedAgent: (i, w) => (i.author.kind === 'agent' && i.author.ownerUnknown !== true && i.author.directedBy === undefined ? { label: 'Unowned agent PR: assign or close', points: w } : undefined),
  ai: (i, w) => {
    if (i.ai.state !== 'findings') return undefined;
    const { high, medium, low } = i.ai;
    if (high > 0) return { label: `AI: ${plural(high, 'high-severity finding', 'high-severity findings')}`, points: w * SEVERITY.high };
    if (medium > 0) return { label: `AI: ${plural(medium, 'medium-severity finding', 'medium-severity findings')}`, points: w * SEVERITY.medium };
    if (low > 0) return { label: `AI: ${plural(low, 'low-severity finding', 'low-severity findings')}`, points: w * SEVERITY.low };
    return undefined;
  },
  newCommits: (i, w) => (typeof i.newCommits === 'number' && i.newCommits > 0 ? { label: 'New commits since you reviewed', points: w } : undefined),
};

/** What the scorer was not told, in words: an input that is unknown adds nothing, and the breakdown says so (F02 plan D5a). */
export function unknownInputs(i: ScoreInputs): string[] {
  const out: string[] = [];
  if (i.repliesWaiting === 'unknown') out.push('replies waiting on you');
  if (i.newCommits === 'unknown') out.push('commits since you reviewed');
  if (i.checks === 'unknown') out.push('checks (which are required is not known)');
  if (lines(i.size) === undefined) out.push('size (this platform gives no line counts)');
  if (i.author.kind === 'agent' && i.author.ownerUnknown === true) out.push('who directs the agent');
  return out;
}

/** The score of a PR and the factors that make it up. */
export function score(inputs: ScoreInputs, weights: RankingWeights): Scored {
  const factors: ScoreFactor[] = [];
  for (const signal of SIGNALS) {
    const got = SIGNAL[signal](inputs, weights[signal]);
    const points = got === undefined ? 0 : Math.round(got.points);
    if (got !== undefined && points !== 0) factors.push({ signal, label: got.label, points });
  }
  const unknown = unknownInputs(inputs);
  if (unknown.length > 0) factors.push({ signal: 'unknown', label: `Not scored, unknown: ${unknown.join(', ')}`, points: 0 });
  return { score: factors.reduce((sum, f) => sum + f.points, 0), factors };
}

/** The factors as a client sees them: the label and its points. */
export const toQueueFactors = (factors: readonly ScoreFactor[]): QueueFactor[] => factors.map(({ label, points }) => ({ label, points }));

/** What the scorer needs that a `QueueItem` does not carry: it comes from the facts and the directory, not from the PR row. */
export interface ScoreExtras {
  requiredReviewer: boolean;
}

/** The scorer's inputs for a queue item. The stack decides how many PRs wait behind this one. */
export function inputsOf(item: QueueItem, extras: ScoreExtras): ScoreInputs {
  return {
    waitHours: item.waitHours,
    p75Hours: item.p75Hours,
    p75From: item.p75From,
    stackedBehind: item.stack === undefined ? 0 : Math.max(0, item.stack.of - item.stack.position),
    requiredReviewer: extras.requiredReviewer,
    repliesWaiting: item.repliesWaiting,
    checks: item.checks,
    size: { added: item.size.added, deleted: item.size.deleted, budget: item.size.budget },
    author: item.author,
    ai: item.ai,
    newCommits: item.newCommits,
  };
}

/**
 * The item with its score and factors worked out from the weights. Only `score` and `factors` change: the risk tier and
 * what decided it (`risk`, `riskFrom`) are the facts section's, and an AI state can raise the score but never touches them
 * (AC-F02-2.3, principle II).
 */
export function rescore(item: QueueItem, extras: ScoreExtras, weights: RankingWeights): QueueItem {
  const scored = score(inputsOf(item, extras), weights);
  return { ...item, score: scored.score, factors: toQueueFactors(scored.factors) };
}
