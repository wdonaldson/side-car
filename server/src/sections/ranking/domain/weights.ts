import type { Principal, ScopeRef, SettingsRegistry, SettingsResolver } from '@prdash/contracts';
import { Type } from '@sinclair/typebox';
import { GLOBAL } from '../../settings/index.js';

/**
 * The ranking settings (F02 T007, AC-F02-2.2): the weight of each of the nine signals, and the p75 a team or a PR
 * with none is held to. All Global in v0.1 (decision 6). A weight is the points its signal adds when it fully applies,
 * on an unbounded scale (decision 1); 0 switches the signal off. The scorer (T006) reads them, only through the
 * resolver; a change goes to the Activity log through the settings section's `onChange`, like every setting.
 *
 * The registry names keys `<section>.<name>`, so the data model's `ranking.weight.age` is `ranking.weightAge` here.
 */
export const RANKING_KEYS = {
  age: 'ranking.weightAge',
  blocking: 'ranking.weightBlocking',
  requiredReviewer: 'ranking.weightRequiredReviewer',
  repliesWaiting: 'ranking.weightRepliesWaiting',
  checks: 'ranking.weightChecks',
  sizePenalty: 'ranking.weightSizePenalty',
  unownedAgent: 'ranking.weightUnownedAgent',
  ai: 'ranking.weightAi',
  newCommits: 'ranking.weightNewCommits',
  defaultP75Hours: 'ranking.defaultP75Hours',
  sizeBudget: 'ranking.sizeBudget',
  /** Whether draft PRs are listed (AC-F02-1.5): off by default, a Global setting. */
  showDrafts: 'ranking.showDrafts',
} as const;

export interface RankingWeights {
  /** Past the team's p75 wait. */
  age: number;
  /** Blocks other PRs (a stack). */
  blocking: number;
  /** I am a required reviewer or a code owner. */
  requiredReviewer: number;
  /** Replies are waiting on me. */
  repliesWaiting: number;
  /** Checks state. */
  checks: number;
  /** Penalty above the size budget (subtracted). */
  sizePenalty: number;
  /** Agent-authored with no human owner. */
  unownedAgent: number;
  /** AI risk or raised: raises only, never lowers. */
  ai: number;
  /** New commits since my review. */
  newCommits: number;
}

/** From the walkthrough prototype's points (`docs/learn/review-queue.html`): its "why" lists give these magnitudes. */
export const DEFAULT_WEIGHTS: Readonly<RankingWeights> = {
  age: 30,
  blocking: 18,
  requiredReviewer: 14,
  repliesWaiting: 12,
  checks: 5,
  sizePenalty: 10,
  unownedAgent: 10,
  ai: 15,
  newCommits: 26,
};

/** Working hours (the active-hours window, AC-F00-9.5) a team with no p75, or a PR in no team, is held to (decision 5). */
export const DEFAULT_P75_HOURS = 24;

const MAX_P75_HOURS = 24 * 30;

/** Changed lines (added plus deleted) above which a PR is over the size budget (a Global default; a scope may set its own). */
export const DEFAULT_SIZE_BUDGET = 400;

const WeightSchema = Type.Number({ minimum: 0 });

export const DEFAULT_SHOW_DRAFTS = false;

export function registerRankingSettings(registry: SettingsRegistry): void {
  const common = { combine: 'nearest' as const, minScope: 'global' as const, globalOnly: true, tab: 'Queue', since: '0.1.0' };
  for (const name of Object.keys(DEFAULT_WEIGHTS) as Array<keyof RankingWeights>) {
    registry.define({ key: RANKING_KEYS[name], schema: WeightSchema, default: DEFAULT_WEIGHTS[name], ...common });
  }
  registry.define({ key: RANKING_KEYS.defaultP75Hours, schema: Type.Number({ exclusiveMinimum: 0, maximum: MAX_P75_HOURS }), default: DEFAULT_P75_HOURS, ...common });
  registry.define({ key: RANKING_KEYS.showDrafts, schema: Type.Boolean(), default: DEFAULT_SHOW_DRAFTS, ...common });
  // Unlike the weights, the budget can differ by scope: a repo of generated code may allow more than the rest (nearest scope wins).
  registry.define({ key: RANKING_KEYS.sizeBudget, schema: Type.Integer({ minimum: 1, maximum: 1_000_000 }), default: DEFAULT_SIZE_BUDGET, combine: 'nearest', minScope: 'repo', globalOnly: false, tab: 'Queue', since: '0.1.0' });
}

export interface RankingSettings {
  weights: RankingWeights;
  defaultP75Hours: number;
  /** The Global budget; `sizeBudgetFor` resolves a scope's own. */
  sizeBudget: number;
  /** List draft PRs (AC-F02-1.5). */
  showDrafts: boolean;
}

/** The size budget in force for a scope (its own, else the nearest one above, else the Global default). */
export const sizeBudgetFor = async (resolver: SettingsResolver, who: Principal, scope: ScopeRef): Promise<number> => (await resolver.get<number>(RANKING_KEYS.sizeBudget, scope, who)).value;

/** The weights and the default p75 in force, read through the resolver. */
export async function readRankingSettings(resolver: SettingsResolver, who: Principal): Promise<RankingSettings> {
  const get = async (key: string): Promise<number> => (await resolver.get<number>(key, GLOBAL, who)).value;
  const entries = await Promise.all((Object.keys(DEFAULT_WEIGHTS) as Array<keyof RankingWeights>).map(async (name) => [name, await get(RANKING_KEYS[name])] as const));
  return { weights: Object.fromEntries(entries) as unknown as RankingWeights, defaultP75Hours: await get(RANKING_KEYS.defaultP75Hours), sizeBudget: await get(RANKING_KEYS.sizeBudget), showDrafts: (await resolver.get<boolean>(RANKING_KEYS.showDrafts, GLOBAL, who)).value };
}

/** Whether drafts are listed, as the Queue panel reads it. */
export const showDraftsOf = async (resolver: SettingsResolver, who: Principal): Promise<boolean> => (await resolver.get<boolean>(RANKING_KEYS.showDrafts, GLOBAL, who)).value;
