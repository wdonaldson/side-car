// Source connector extension point. Section: connectors. See ADR-0013, ADR-0012.
// One contract suite runs against GitHub, Azure DevOps and the fake platform.

import type { Extension } from './extension.js';
import type { ActionContext } from './actions.js';
import type { ChangeSource } from './change-events.js';
import type { PrKey } from './storage.js';

export const SOURCE_CONNECTOR_CONTRACT_VERSION = '1.0.0';

/** Short-lived token for one call. Connectors never see a credential reference or read a secret file. */
export interface TokenSource { getToken(): Promise<{ reveal(): string; expiresAt?: number }> }

export interface ConnectorCapabilities {
  voteKinds: readonly string[];                       // GitHub: approve, request-changes, comment; ADO: 10, 5, -5, -10
  rerunChecks: 'all' | 'actions-only' | 'none';
  autoMerge: boolean;
  iterations: boolean;                                 // ADO iterations; GitHub uses head SHAs
  ownershipSource: 'codeowners' | 'path-policy' | 'none';
}

export interface SourceRef { sourceId: string; baseUrl: string }
export interface ScopeNodeDto { level: 'org' | 'repo'; platformId: string; naturalKey: string; name: string; parent?: string }
export interface PrDto { prKey: PrKey; platformId: string; repo: string; state: string; headSha: string; updatedAt: number; [k: string]: unknown }
export interface PrDetailDto extends PrDto { threads: unknown[]; votes: unknown[]; checks: unknown[]; policies: unknown[]; revisions: unknown[]; files: unknown[]; workItems: unknown[] }
export interface IdentityDto { platformUserId: string; login: string; kind: 'person' | 'service' | 'bot' }
export interface BudgetSnapshot { remaining: number; resetAt: number }

export interface ConnectorReads {
  discover(src: SourceRef): AsyncIterable<ScopeNodeDto>;
  changeSource(src: SourceRef, scopes: readonly string[]): ChangeSource;
  getPrDetail(pr: PrKey): Promise<PrDetailDto>;
  getFileContent(repo: string, sha: string, path: string): Promise<Uint8Array>;
  getOwnershipRules(repo: string, ref: string): Promise<unknown[]>;
  getIdentity(): Promise<IdentityDto>;                 // who the credential is: may be a service account
  listTeams(scope: string): AsyncIterable<unknown>;
  rateBudget(): BudgetSnapshot;
}

/** Every write takes an ActionContext. Exported only to the `actions` section. */
export interface ConnectorWrites {
  vote(ctx: ActionContext, pr: PrKey, vote: string, body?: string): Promise<{ platformRef: string }>;
  comment(ctx: ActionContext, pr: PrKey, body: string, location?: { path: string; line: number }): Promise<{ platformRef: string }>;
  reply(ctx: ActionContext, threadId: string, body: string): Promise<{ platformRef: string }>;
  setThreadState(ctx: ActionContext, threadId: string, resolved: boolean): Promise<void>;
  merge(ctx: ActionContext, pr: PrKey, method: string): Promise<void>;
  setAutoMerge(ctx: ActionContext, pr: PrKey, on: boolean): Promise<void>;
  setReviewers(ctx: ActionContext, pr: PrKey, add: readonly string[], remove: readonly string[]): Promise<void>;
  setAssignee(ctx: ActionContext, pr: PrKey, account: string): Promise<void>;
  setLabels(ctx: ActionContext, pr: PrKey, labels: readonly string[]): Promise<void>;
  close(ctx: ActionContext, pr: PrKey): Promise<void>;
  rerunChecks(ctx: ActionContext, pr: PrKey, names?: readonly string[]): Promise<void>;
}

export interface SourceConnector extends Extension {
  readonly contract: 'source-connector';
  readonly platform: string;                           // 'github', 'ado', 'fake'
  readonly capabilities: ConnectorCapabilities;
  create(src: SourceRef, tokens: TokenSource): { reads: ConnectorReads; writes: ConnectorWrites };
}
