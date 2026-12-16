# Research: integrating F00–F16 into one module architecture

Status: research input for `/speckit-plan` on F00 (#101), issues #102–#107. Not a decision; the ADRs proposed in §8 are.
Sources: constitution 1.2.0 (incl. X *Proven by section*, XI *Transparent by default*, Node + PM2), `AGENTS.md`, `docs/architecture.md` (draft), ADR-0001–0006, `docs/vision.md`, epic bodies F00–F16, `docs/learn/review-queue.html`.

**Headline findings**

1. The epics fit a section architecture, but four behaviours have **no owner in any epic**: teams and cross-platform identity, the Activity log (constitution XI), the fast-path/content-check definition, and a large set of settings keys that no Settings tab hosts (§7.2).
2. **One hard conflict with a NON-NEGOTIABLE principle**: away mode "routes" new requests to a backup (AC-F03-6.6), which is an automatic reviewer change on the platform, against principle IV.
3. **Milestone inversions**: M1 features consume things scheduled for M2–M5 (p75 from F14, writes from F05, content check from F08, `git range-diff` from F09). The architecture must pull those cores forward, or the epics must change (§7.4).
4. Every platform write should go through **one `actions` section**; it is the only structural way to satisfy principles I and IV, which today are restated in seven epics.
5. The owner's **criteria engine** (§5) fits as a tier-1 `criteria` section. It turns two of the nine code extension points (urgency criteria, auto-review rules) into data and adds two code ones (fact providers, operators). Constitution floors stay in code, applied after any user criteria.

---

## 1. Sections

A section is the unit for TDD focus, a Playwright suite (`e2e/<section>/`), a log namespace (`prdash:<section>:<component>`) and PR scope. Each section has the same internal shape: `domain/` (pure, test-first), `app/` (use cases, event handlers), `adapters/` (I/O), `api/` (HTTP routes), `index.ts` (the only public surface). The web mirrors it with `web/src/sections/<section>/`.

Tiers give the dependency direction: a section may depend only on sections in a **lower** tier (plus `core`). Same-tier dependencies are allowed only where the "May depend on" column lists them, and must stay acyclic (for example `settings` → `storage`, `criteria` → `settings`).

| # | Section | Tier | Responsibility | Owns (data) | Epics / ACs served | May depend on |
|---|---|---|---|---|---|---|
| 1 | `service` | 1 | Fastify loopback server, per-launch token, Host/Origin checks, typed API + WS invalidation, version, **Activity log**, diagnostics bundle, PM2 entry points | ActivityEntry, launch token (memory/0600 file) | AC-F13-2.1, 2.2; AC-F00-6.1 (version), 6.3; constitution XI (no AC) | core |
| 2 | `storage` | 1 | SQLite (WAL), numbered migrations, backup-before-migrate, retention, vacuum, clear cache, event log, job table, consumer cursors | schema, `events`, `jobs`, `cursors`, `meta` | AC-F13-1.1–1.3, 3.1, 3.2; AC-F00-6.1 | core |
| 3 | `credentials` | 1 | Credential references, read-at-use secret provider, Test (API + `git ls-remote`), file-permission and expiry checks, redaction patterns | CredentialRef, CredentialStatus | AC-F12-1.1–4.2; source of AC-F03-1.8 | core, storage |
| 4 | `settings` | 1 | Settings-key registry, scope tree, resolver `get(key, scope)`, overrides, export/import | Override, prompt/rule export bundle | AC-F11-1.1–4.1; resolver half of AC-F03-6.8, AC-F09-5.1, AC-F10-3.1; AC-F00-5.2 | core, storage |
| 4b | `criteria` | 1 | Declarative criteria engine (§5): fact catalog contract, schema, validator, compiler, three-valued evaluator, explanations, rule-pack import/export | criteria definitions (a settings collection), `criteria_results` (materialized) | definitions behind AC-F02-3.1, 3.2; AC-F03-1.2, 1.7, 6.2, 6.8; AC-F04-1.1, 3.1; AC-F08-1.2, 3.1, 3.2; AC-F10-1.1, 1.3, 3.2, 3.3 | core, settings |
| 5 | `connectors` | 2 | GitHub and ADO adapters behind one contract: reads, writes (write port exported only to `actions`), capabilities, rate-limit headers, recorded fixtures | none (stateless); fixture recordings | AC-F01-1.1, 1.4, 5.1; AC-F00-2.2; platform halves of AC-F06-1.1, AC-F07-2.2 | core, credentials (SecretProvider port) |
| 6 | `workspace` | 2 | Clone discovery, PR ref fetch, detached worktrees, cleanup, disk cap, `range-diff`, open in editor/terminal | Clone, Worktree | AC-F09-4.2, 4.7, 5.4, 5.5; git half of AC-F06-3.1 | core, credentials, settings, storage |
| 7 | `sync` | 3 | Scheduler, incremental polls, exclusions, budgets, partial sync, offline cache, normalization, **change-event emission**, backfill | Source/Org/Repo catalog, PR cache (PR, revision, file, thread, comment, vote, check, policy, work-item link), SyncCursor, RateBudget | AC-F01-1.2, 1.3, 2.1–2.4, 3.1, 3.2, 4.1; AC-F14-3.2 (backfill) | connectors, credentials, settings, storage |
| 8 | `directory` | 4 | People, platform identities, "me" per source, teams and membership, review load | Person, Identity, Team, Membership | **No epic owns it.** Needed by AC-F02-3.1 (my teams), AC-F03-2.1, 6.4, 6.5, AC-F04-1.2, AC-F08-1.1, AC-F14-1.2 | sync (read), settings, storage |
| 9 | `facts` | 4 | Fact providers and the **snapshot builder**: file kinds, content check, provenance (via `agent-detector` criteria), ownership, risk tier and fast path (via criteria plus floors), readiness, stacks/blocking, bot classification | Provenance, RiskAssessment, OwnershipMatch, Readiness, Relation (derived, cached) | AC-F04-1.1–3.2; AC-F03-2.1–2.3; AC-F05-1.1; AC-F08-3.2 | sync, directory, criteria, settings, storage |
| 10 | `conversations` | 4 | Thread list, whose-turn, replies waiting on me, reply/resolve/reopen (via actions) | ThreadState (derived), reply drafts via `review` drafts | AC-F07-1.1–2.2; AC-F03-3.1 data | sync, directory, facts, storage |
| 11 | `agent-runner` | 4 | Engines, models per tier, prompt presets, run queue, limits and spend, findings parse, AI state, feedback, canary, stale-on-push | ReviewRun, Finding, FindingFeedback, PromptPreset | AC-F09-1.1–3.4, 4.1, 4.3–4.6, 5.1–5.3; AC-F00-2.3 | workspace, facts, settings, credentials, storage |
| 12 | `auto-review` | 5 | Rule instances on change events, raise threshold, simulate, estimate | AutoReviewRule, RaiseDecision | AC-F10-1.1–3.3; data half of AC-F03-5.1; AC-F09-3.2 | agent-runner, facts, settings, storage |
| 13 | `metrics` | 4 | p75 pickup per team, flow metrics, AI acted-on rate, coverage, baseline, lab timings, export | MetricSample, Baseline, LabRun | AC-F14-1.1–3.2; AC-F09-2.3 (rate); p75 for AC-F02-3.2 | sync, directory, storage (reads agent-runner tables via its query port) |
| 14 | `ranking` | 5 | Ranking signals, score + breakdown, views, search (FTS5), grouping, quick-select | RankScore + contributions (derived), search index | AC-F02-1.1–5.1; AC-F08-1.1, 1.2, 4.1; AC-F09-1.3 (ranking half) | facts, conversations, agent-runner, metrics, directory, settings |
| 15 | `review` | 5 | Diff assembly, viewed marks (reset on change), since-my-last-review, drafts, **approval policy** (server-side gate) | ViewedMark, ReviewMark (last reviewed head), Draft | AC-F06-1.1–4.1; AC-F05-2.1, 2.2, 2.5; AC-F04-2.3 | workspace, connectors (read port), facts, agent-runner, settings, storage |
| 16 | `focus` | 6 | Focus reasons, urgency criteria and Critical (incl. system items), snooze, hide 1h, Not me, slots, away, follow-ups, "Why is this here?" | Snooze, Hide, FollowUp, AwayState (FocusEntry derived) | AC-F03-1.1–1.9, 3.1, 4.1, 5.1, 6.1–6.3, 6.5–6.8 | ranking, review, conversations, facts, credentials (status), settings |
| 17 | `actions` | 6 | **The only write path**: click-bound action ids, confirmation model, PR actions, bulk panel + eligibility, cap of 5 in code, per-PR results, audit | Action, ActionBatch, ActionResult | AC-F05-2.3, 2.4, 2.6; AC-F08-2.1–2.3, 3.1, 3.3–3.5; AC-F04-2.2, 2.4; AC-F03-3.2, 4.2, 6.4; AC-F07-2.2; AC-F09-2.1; AC-F15-2.1; SC-F05-1 | connectors (write port), review (approval policy), facts, directory, settings, storage |
| 18 | `notifications` | 7 | Digest, opt-in desktop kinds, quiet hours, nudge eligibility (the post itself goes through `actions`) | NotificationLog, NudgeLog | AC-F15-1.1–2.2; notification halves of AC-F10-2.1 and F03 "Now" alerts | focus, actions, settings, storage |
| 19 | `theming` | web | Tokens, Light/Dark/System, brand-pack load and validation, contrast check (pack file read on server via `service`) | ThemePackRef (a setting), validation report | AC-F16-1.1–4.2; AC-F00-5.3 | core (web), settings via API |
| 20 | `shell` | web | Frame, nav and counts, keyboard ring, toasts, confirm dialog, Synced chip, Open-in-source link, Settings frame | none | AC-F02-4.2 (with ranking), AC-F03-1.9, AC-F05-3.1, UI of AC-F01-2.1/2.2 | theming, `shared` API client |

Notes:
- `core` (not a section): ids, `Result`, `Clock`, logger with redaction, event types, `Registry`, `Explanation`. No I/O.
- Backend-only sections (`storage`, `credentials`, `workspace`, `connectors`) get **integration suites** (Vitest on fixtures, real git in temp dirs) rather than Playwright suites; their ACs are still tagged. Proposal for constitution X wording: "Playwright or integration suite".
- I split the owner's "ranking-and-focus" in two: F03 alone has 30 ACs and its own state (snooze, away, follow-ups). One section would be the largest test suite and the slowest gate.
- `directory` and the Activity part of `service` exist because the epics need them, not because an epic asks for them (§7.2).

## 2. Module and dependency map

```
package.json              npm workspaces
packages/core/            @prdash/core       pure types, Clock, logger(+redact), Registry, events
packages/contracts/       @prdash/contracts  extension-point interfaces, VERSION per contract, contract test kits
packages/shared/          @prdash/shared     API schema (TypeBox/zod) + generated client, DTOs; no logic
server/                   @prdash/server
  src/sections/<section>/{domain,app,adapters,api,index.ts}
  src/registrations.ts    the one place built-in extensions are registered
  src/bin/service.ts      composition root: http + user-state sections
  src/bin/worker.ts       composition root: sync, consumers, agent runs, digest, housekeeping
  src/bin/dev.ts          both roots in one process (tests, Playwright, `npm run dev`)
web/                      @prdash/web  src/{shell,theme,sections/<section>}
e2e/<section>/*.spec.ts   Playwright, one project per section, tests tagged @AC-Fnn-x.y
fixtures/                 recorded GitHub/ADO responses, fixture repos, seed DB
ecosystem.config.cjs      PM2: prdash-service, prdash-worker
```

**No separate `worker/` package.** The worker runs the same section code with a different composition root; a separate package would either duplicate sections or import server internals. Two entry points, one package.

**Dependency rule**
1. `web` → `shared` only (never `server`, never `contracts` implementations). AC-F00-5.1.
2. `server` sections → lower tiers via `index.ts` only; no deep imports; no cycles.
3. `domain/` folders import only `core` and other `domain/` types: no `node:*`, `better-sqlite3`, `execa`, `fetch`.
4. Capability confinement: `better-sqlite3` only in `storage`; `execa`/`child_process` only in `workspace` and `agent-runner/adapters/engines`; keychain/secret file reads only in `credentials`; `connectors/write` only from `actions`; raw `overrides` table only in `settings`.
5. Literal colours, fonts, radii only in `web/src/theme/tokens/*` (stylelint + ESLint). AC-F00-5.3, AC-F16-4.1.

**Checkable form** (`.dependency-cruiser.cjs`, excerpt):

```js
const S = 'server/src/sections';
module.exports = { forbidden: [
  { name: 'no-cycles', severity: 'error', from: {}, to: { circular: true } },
  { name: 'web-only-shared', from: { path: '^web/' }, to: { path: '^(server|packages/contracts)/' } },
  { name: 'section-public-api', comment: 'import other sections only via index.ts',
    from: { path: `^${S}/([^/]+)/` }, to: { path: `^${S}/([^/]+)/.+`, pathNot: [`^${S}/$1/`, `^${S}/[^/]+/index\\.ts$`] } },
  { name: 'domain-is-pure', from: { path: `^${S}/[^/]+/domain/` },
    to: { dependencyTypes: ['core', 'npm'], pathNot: '^packages/core' } },
  { name: 'sqlite-only-in-storage', from: { pathNot: `^${S}/storage/` }, to: { path: 'better-sqlite3' } },
  { name: 'processes-confined', from: { pathNot: `^${S}/(workspace|agent-runner/adapters)/` }, to: { path: '(execa|^child_process)' } },
  { name: 'writes-only-from-actions', from: { pathNot: `^${S}/(actions|connectors)/` }, to: { path: `^${S}/connectors/write` } },
  // tier rule generated from tiers.json: from tier N to any section with tier >= N is an error
]};
```

The tier table above lives in `server/src/sections/tiers.json`; a small script generates the tier rules so the table in `docs/architecture.md` and the check can't drift. ESLint `no-restricted-syntax` catches raw settings reads (`db.prepare(...overrides...)` outside `settings`) and `console.*`. AC-F00-5.2's "value shaped like a token in a log or the database" is a runtime test: fixture secrets are seeded, then logs, DB file and exports are scanned.

## 3. Domain model

State is **stored normalized and derived on change**, not event-sourced: the event log triggers recomputation and feeds metrics; it is not the source of truth for current state (that is the platform, cached).

Stable keys matter: F01 (transfer, rename) and F11 (overrides follow a moved repo) both require platform-stable ids (GitHub node ids, ADO GUIDs), never `org/repo` names.

| Entity | Key / main fields | Owner |
|---|---|---|
| Source | platform, base URL, credential refs per scope | sync (config) / credentials (refs) |
| ScopeNode | Global, Source, Org/Project, Repo; stable platform id, parent | sync (discovery); settings keys overrides by it |
| PullRequest | prKey = sourceId + platform PR id; repo, author identity, state, base/head refs, title, body (untrusted), labels, timestamps (platform) | sync |
| Revision | prKey + headSha (GitHub) / iteration id (ADO), pushedAt, forcePush flag | sync |
| ChangedFile | prKey + revision + path; status, blob/content hash, additions/deletions | sync |
| Thread / Comment | platform ids, location (path, line, revision), author identity, body (untrusted), resolved | sync; state derived by conversations |
| ReviewerRequest / Vote | reviewer identity or team, required flag, vote, revision voted on | sync |
| Check / PolicyRequirement | name, required flag, state, revision | sync |
| WorkItemLink | platform ref (`#123`, `AB#123`), priority/incident tags | sync |
| Person / Identity / Team / Membership | person ↔ identities per source; app-defined teams map to platform teams/groups and repos | directory |
| Provenance | agent name, detection rule matched, accountable human | facts |
| RiskAssessment | tier, matching path rule; content-check flags; fast-path eligible (AI never input) | facts |
| OwnershipMatch | rule, pattern, via team, owned file count | facts |
| Readiness | checklist items with source | facts |
| RankScore | score, contributions[{signalId, points, explanation}] | ranking |
| FocusEntry / CriticalItem | subject (PR or Source), reasons, criteria met, urgency | focus (derived) |
| Snooze, Hide, FollowUp, AwayState | user-local state | focus |
| ViewedMark | prKey, path, content hash viewed | review |
| ReviewMark | prKey, viewer, last reviewed revision | review |
| Draft | target (line comment, review body, reply, composer), text, caret | review |
| ReviewRun | prKey, revision, engine, model, preset, trigger (rule ids, manual, bulk, test), state, cost, duration, stale | agent-runner |
| Finding / FindingFeedback | severity, file:line, title, body; feedback Useful/Wrong/Noise + reason, model, preset | agent-runner |
| PromptPreset | name, template | agent-runner |
| AutoReviewRule / RaiseDecision | trigger, scope list, model, then; threshold applied | auto-review |
| Clone / Worktree | remote match, path, PR, lastUsed, size | workspace |
| Action / ActionBatch / ActionResult | actionId, clickId, kind, targets, confirmation text shown, platform response | actions |
| ChangeEvent | seq, idempotency key, kind, prKey, platform timestamp, backfill flag | sync (written), storage (log) |
| SettingDefinition (code) / Override (row) | key, type, default, scopes, globalOnly / scope, value | settings |
| CredentialRef / CredentialStatus | kind, path or keychain item or CLI; identity, scopes, expiry, perms warning | credentials |
| MetricSample, Baseline, LabRun | team, window, value, n, coverage | metrics |
| NotificationLog, NudgeLog | kind, subject, day key | notifications |
| ActivityEntry | correlation id, section, what, why, cost, actionId | service |

## 4. Extension points

All contracts live in `@prdash/contracts`, each with `CONTRACT_VERSION` and a contract test kit. Shared pieces:

```ts
export interface Extension { readonly id: string; readonly contract: ContractName; readonly contractVersion: string; // semver
  readonly settings?: SettingDefinition[] }           // keys the extension contributes (e.g. fireOn_<criterion>)
export interface Explanation { text: string; data?: Record<string, unknown>; settingsScope?: ScopeRef }
export interface EvalContext { pr: PrSnapshot; viewer: Viewer; settings: ScopedSettings; now: Instant } // read-only, pure
```

```ts
// Source connector
export interface SourceConnector extends Extension { platform: string;
  capabilities: ConnectorCapabilities;                 // e.g. rerunChecks:'all'|'actions-only'|'none', voteKinds[]
  discover(src: SourceRef): AsyncIterable<ScopeNodeDto>;
  listChangedPrs(scope: ScopeRef, since: Cursor): AsyncIterable<PrDto>;
  getPrDetail(pr: PrRef): Promise<PrDetailDto>;        // threads, votes, checks, policies, revisions, work items, files
  getFileContent(repo: RepoRef, sha: string, path: string): Promise<Uint8Array>;
  getOwnershipRules(repo: RepoRef, ref: string): Promise<OwnershipRuleDto[]>; // CODEOWNERS or ADO path policies
  getIdentity(): Promise<IdentityDto>; listTeams(scope: ScopeRef): AsyncIterable<TeamDto>;
  rateBudget(): BudgetSnapshot;
  write: ConnectorWrites }                             // vote, comment, reply, resolve, merge, autoMerge, reviewers,
                                                       // assignee/owner, labels, close, rerunChecks, rerequest
// Review engine
export interface ReviewEngine extends Extension { capabilities: { readsWorkspace: boolean; external: boolean; reportsCost: boolean };
  run(req: { workspace?: WorktreeHandle; diff: DiffBundle; prompt: RenderedPrompt; model: string;
             limits: RunLimits; signal: AbortSignal }): Promise<EngineResult> } // raw JSON + cost; parsing is the host's
// Auto-review rule (kind = code; instances = rows)
export interface AutoReviewRuleKind extends Extension { triggers: ChangeEventKind[];
  matches(ev: ChangeEvent, ctx: EvalContext, params: unknown): RuleMatch | null }
// Ranking signal
export interface RankingSignal extends Extension { score(ctx: EvalContext): { points: number; why: Explanation } | null }
// Urgency criterion (may emit system items, e.g. credential expiry)
export interface UrgencyCriterion extends Extension { defaultOn: boolean; urgency: 'now' | 'today' | 'soon';
  evaluate(ctx: EvalContext): CriticalHit | null; evaluateSystem?(s: SystemContext): CriticalItem[] }
// Focus reason
export interface FocusReason extends Extension { order: 1|2|3|4|5; applies(ctx: EvalContext): { why: Explanation; card: CardHint } | null }
// Notification channel
export interface NotificationChannel extends Extension { destinations: NetworkDestination[]; // [] for desktop
  deliver(msg: DigestMessage | AlertMessage): Promise<DeliveryResult> }
// Settings key
export interface SettingDefinition<T = unknown> { key: string; schema: TSchema<T>; default: T;
  minScope: ScopeLevel; globalOnly: boolean; secretRef?: boolean; tab: SettingsTab; since: string }
// Theme and brand pack: data, validated by JSON Schema (packSchemaVersion), not code
```

Two contract-level rules carry the principles: `RankingSignal`, `UrgencyCriterion` and `FocusReason` receive AI state only as a **raise-only** view (`ctx.pr.ai.raised`, severities), and the host clamps: no AI-sourced contribution may be negative, and `facts` never receives AI input at all (AC-F02-2.3, AC-F09-1.3, AC-F10-1.3). `ReviewEngine` receives no connector and no write port; findings are data.

**Registry pattern.** `Registry<T extends Extension>` per contract, filled only from `server/src/registrations.ts` (static imports; built-in only in v1, as F00 proposes). `register()` checks `contract` name, `id` uniqueness and **semver compatibility**: the extension's major must equal the host's major and its minor must be ≤ the host's. It also registers the extension's `settings` into the settings registry, so F11's `fireOn_*` keys come from the criteria themselves. Adding the fake connector, engine or criterion (AC-F00-2.2, 2.3, SC-F00-1) touches its folder plus one line in `registrations.ts`.

**Version check in CI (AC-F00-2.4).** API Extractor writes `packages/contracts/api/<contract>.api.md`; CI diffs it against `main`. A changed report with an unchanged `VERSION` fails; a removed or narrowed member without a major bump fails. Theme packs: a JSON Schema change follows the same rule.

**Superseded in part by §5.** With the criteria engine, urgency criteria, auto-review rules, views, groups, risk tiers, agent detectors and bulk pre-filters become **data**, not code contracts. The code contracts that remain are listed in §5.6. Changing the list in constitution VII needs an amendment (MINOR).

## 5. Criteria engine (owner requirement)

**Requirement.** These must be formal, declarative criteria, editable in Settings and creatable without code: views and groups ("Low-risk fast path", "Past p75 wait", "Unowned agent PRs", "Over size budget", "Ready to merge"), urgency criteria, auto-review triggers, risk tiers and bulk pre-filters. They are conditions over a typed, documented set of PR facts, combined with `all`/`any`/`not`. They are versioned, stored as settings that resolve through the scope cascade, and imported or exported as rule packs. Constitution floors stay in code and are applied after user criteria.

### 5.1 Facts model

A **fact** is a named, typed, documented value about a PR (or a source, or an event). It comes from a **fact provider**, which is code owned by one section. The fact catalog is versioned (`facts@1.x`) and generated into the docs and the Settings editor (label, type, unit, example, origin).

| Group | Facts (examples) | Type | Origin | Provider (section) | Stratum |
|---|---|---|---|---|---|
| pr | `platform`, `repo`, `baseBranch`, `headBranch`, `labels`, `isDraft`, `createdAt`, `age` | enum, string, string[], duration | platform | sync | 0 |
| workItem | `workItem.linked`, `workItem.priority`, `workItem.tags`, `workItem.isIncident` | bool, int, string[] | platform | sync | 0 |
| size | `size.files`, `size.linesChanged`, `size.overBudget` | int, bool | platform + setting | sync | 0 |
| files (per file) | `file.path`, `file.status`, `file.lines`, `file.kind` (`source`, `test`, `docs`, `generated`, `lockfile`, `manifest`, `ci-config`, `install-script`, `binary`, `migration`) | quantified list | platform + classifier | facts | 1 |
| content | `content.newDependencies`, `content.newInstallScripts`, `content.ciConfigChanged` | int, bool | derived (manifest diff parse) | facts | 1 |
| author | `author.type` (`human`, `bot`, `agent`), `author.agentName`, `author.accountableHuman`, `author.team`, `author.isViewer` | enum, ref | derived | facts, directory | 1 |
| checks | `checks.required` (`passing`, `failing`, `pending`, `none`), `checks.failingNames` | enum, string[] | platform | sync | 0 |
| approvals | `approvals.count`, `approvals.remaining`, `approvals.changesRequested`, `approvals.viewerIsLastRequired`, `approvals.viewerApprovalStale` | int, bool | platform + viewer | sync, review | 0 |
| reviewers | `reviewers.viewerRequested`, `reviewers.rerequestCount`, `reviewers.nudgeCount` | bool, int | platform + viewer | sync | 0 |
| ownership | `owners`, `ownership.viewerOwns`, `ownership.ownedFiles` | ref[], bool, int | derived | facts | 1 |
| conversation | `threads.unresolved`, `threads.waitingOnViewer`, `mentions.unansweredOfViewer` | int | derived | conversations | 1 |
| readiness | `readiness.conflict`, `readiness.mergeable`, `readiness.ready`, `readiness.autoMergeOn` | bool | derived | facts | 2 |
| relations | `relations.blocksCount`, `relations.isStackBase` | int, bool | derived | facts | 1 |
| time | `wait.onViewer` (business hours), `wait.vsSla`, `wait.vsTeamP75`, `team.p75` (may be unknown), `autoClose.in` | duration, ratio | derived + clock | metrics, facts | 1 |
| risk | `risk.tier`, `risk.ruleMatched` | enum, ref | **criteria** (risk-tier kind) | facts | 2 |
| fast path | `fastPath.eligible` | bool | **criteria** + floor | facts | 3 |
| ai | `ai.state`, `ai.highestSeverity`, `ai.raised`, `ai.openFindings` | enum, int | **ai** | agent-runner | 4 |
| event (triggers only) | `event.kind`, `event.forcePush`, `event.backfill` | enum, bool | platform | sync | 0 |

Rules of the model:
- **Strata.** A criterion that defines a fact (risk tier, fast path, agent detection) may reference only facts from lower strata. Cycles are rejected on save. Evaluation runs stratum by stratum.
- **Origin `ai` is quarantined.** Criteria of kind `risk-tier`, `fast-path`, `bulk-prefilter` and `agent-detector` cannot reference `ai.*` facts; the validator rejects them. This is principle II as a schema rule, not a convention.
- **Unknown is a value.** Facts can be `unknown` (no p75 yet, no checks configured). Logic is three-valued: a criterion matches only on `true`, and the explanation says which fact was unknown (F02 edge "uses the Global default and says so").
- **Viewer-relative facts** (`*.viewer*`) make results per viewer. That is trivial in the standalone tool, and it marks the hosted seam: results are keyed by PR and viewer.
- **Untrusted text** (`title`, `body`, comment text) is exposed only to `containsAny` with literal strings. There is no regex (ReDoS), and PR text can never change a criterion.

### 5.2 Criteria schema (JSON sketch)

```json
{
  "schemaVersion": "1.0",
  "id": "view.low-risk-fast-path",
  "kind": "view",
  "version": 4,
  "label": "Low-risk fast path",
  "description": "Docs, tests and dev-dependency PRs with green checks.",
  "subject": "pr",
  "params": { "maxLines": { "type": "integer", "default": 200, "min": 1 } },
  "when": { "all": [
    { "fact": "fastPath.eligible", "op": "eq", "value": true },
    { "fact": "size.linesChanged", "op": "lte", "value": { "param": "maxLines" } },
    { "not": { "fact": "labels", "op": "containsAny", "value": ["do-not-merge"] } }
  ]},
  "then": { "section": "my-queue", "order": 6, "sort": "score" }
}
```

```json
{ "id": "fastpath.default", "kind": "fast-path", "version": 2, "schemaVersion": "1.0",
  "when": { "all": [
    { "fact": "risk.tier", "op": "eq", "value": "low" },
    { "fact": "checks.required", "op": "eq", "value": "passing" },
    { "allFiles": { "fact": "file.kind", "op": "in", "value": ["docs", "test", "lockfile"] } }
  ]} }

{ "id": "urgency.waiting-on-you", "kind": "urgency", "version": 1, "schemaVersion": "1.0",
  "params": { "days": { "type": "integer", "default": 3, "enum": [1, 2, 3, 5] } },
  "when": { "fact": "wait.onViewer", "op": "gte", "value": { "duration": { "param": "days" }, "unit": "businessDays" } },
  "then": { "urgency": "soon", "chip": "Waiting {{wait.onViewer}}" } }

{ "id": "autoreview.agent-prs-in-my-teams", "kind": "auto-review", "version": 1, "schemaVersion": "1.0",
  "on": ["pr.opened", "pr.pushed"],
  "when": { "all": [ { "fact": "author.type", "op": "eq", "value": "agent" },
                     { "fact": "author.team", "op": "in", "value": { "setting": "directory.myTeams" } },
                     { "fact": "event.backfill", "op": "eq", "value": false } ] },
  "then": { "review": { "model": "tier", "preset": "agent-strict" } } }
```

- **Kinds**, each with its own `then` schema: `view`, `group` (a grouping key expression), `urgency`, `auto-review`, `risk-tier` (an ordered list; first match wins, AC-F04-3.1), `fast-path`, `bulk-prefilter`, `agent-detector` (ordered by confidence, F04), `ranking-flag` (`then.points`).
- **Operators** are typed per fact type: `eq`, `in`, `lt`, `lte`, `gt`, `gte`, `between`, `containsAny`, `containsAll`, `isEmpty`, `count`, `glob` (picomatch, precompiled), and the file quantifiers `anyFile`, `allFiles`, `noFile`, `countFiles`.
- **Values** may be literals or references: `{ "param": … }`, `{ "setting": … }` (resolved for the PR's scope), or `{ "duration": …, "unit": "businessDays" }`.
- **No kind can post.** No `then` schema has a post, vote, merge or reviewer-change field. AC-F10-3.3 is guaranteed by the schema.
- **Limits**: depth ≤ 8, ≤ 64 nodes per criterion, ≤ 200 criteria per scope. These keep import safe and evaluation bounded.

### 5.3 Storage, cascade, packs and versions

- Criteria are settings. The settings registry gains a **collection** key type: `criteria` is one key whose value is a map `id → definition`, and the cascade merges **per item by id**. A scope can override `enabled`, override `params` (the common case: `days` for one project, AC-F03-6.8), or replace `when` entirely (Advanced). F11's `fireOn_*`, `fireDays`, `fireBranches` and `riskRules` become criteria params and items, not hand-written keys.
- Every PR is evaluated with the criteria **resolved for its own repo scope**, so a view that spans scopes is still correct.
- **Versions.** `schemaVersion` (the criteria language, semver), `facts@` (the catalog, semver; facts are deprecated, never silently removed) and `version` per criterion (an integer, bumped on every save). Results and explanations record the criterion `version`, so "why" is reproducible.
- **Rule packs** are a JSON file: `{ packVersion, schemaVersion, facts: ">=1.2 <2", criteria: [...], prompts?, rules? }`. Import validates the schema and the fact references; an invalid criterion is listed and disabled, and the rest applies (the same model as F16 brand packs, AC-F16-2.2). The built-in defaults ship as `packs/builtin.json`: the views, ten urgency criteria, five seeded auto-review rules, risk tiers and agent detectors. Export and import use F11's path (AC-F11-4.1).
- **Settings UI** (admin area): a Criteria tab per kind with a structured editor (fact picker from the catalog, typed operators), a live "matches N of current PRs" preview, and **Simulate** over the last 30 days through the replay path (§6). That is the same tool as AC-F10-3.2, generalized to every kind.

### 5.4 Evaluation and "why it matched"

```ts
type Tri = true | false | 'unknown';
interface Trace { node: string; result: Tri; facts: Record<string, unknown>; text: string; children?: Trace[] }
interface CompiledCriterion { id: string; version: number; factsUsed: Set<FactId>;
  eval(s: FactSnapshot): Tri; explain(s: FactSnapshot): Trace }   // explain only on demand
```

- **Compile once**, evaluate many: the definition plus resolved params for a scope compiles to closures. Cache key: `(criterionId, version, scopeId)`. Recompile on `settings.changed` for the affected ids.
- **Explanations** use the minimal satisfying subtree. For `all`, every child is shown; for `any`, the first true child; for `not`, the false child. Each leaf renders from the fact's label and an operator template: "Every changed file is docs, test or lockfile (3 of 3)". "Unknown" leaves say why. The trace carries the criterion `id`, `version` and the scope its value resolved from, which is exactly what AC-F03-6.2 and AC-F02-2.1 need.
- **Floors after criteria (code, not configurable).** The final answer for a guarded kind is `user(pr) AND floor(pr)`, so user criteria can only narrow:

| Kind | Floor in code (cannot be configured away) | Source |
|---|---|---|
| fast-path | no `ai.*` input (validator); open AI findings only remove eligibility | II, AC-F10-1.3, AC-F09-1.3 |
| bulk-prefilter | human-authored; risk low; every file viewed; required checks green; no open AI findings; content-check minimum (no new install scripts, dependencies or CI config); agent PRs never; **≤ 5 per batch in the action code path** | I, AC-F08-3.1–3.4 |
| risk-tier | no `ai.*` input; AI can never lower a tier | II |
| auto-review | `then` can only queue a run; `event.backfill` is false unless the user opts in; caps and spend limits apply after the match | IV, AC-F09-3.4 |
| urgency | static list, warning above 5 items; criteria choose membership, never presentation | VIII, AC-F03-1.2, 1.3 |
| approve gate | not a criterion at all | I |

  Floors also produce trace nodes ("Left out: agent-authored, approve one at a time"), so the skipped reasons in AC-F08-2.2 come from the same explanation path.

### 5.5 Where it sits

- **`criteria` section, tier 1** (beside `settings`): the schema, validator, compiler, three-valued evaluator, explainer, fact-catalog contract (`FactProvider`) and pack import/export. Pure, with no I/O beyond the settings reader. It is ideal for test-first work: a table of fixtures per operator, plus property tests (for example `not(not(c)) ≡ c`, and adding a condition to `all` never widens the match).
- **Fact providers** live in the sections that own the data (sync, facts, directory, conversations, metrics, review, agent-runner) and implement the `FactProvider` contract from `criteria`. They are wired in `registrations.ts`, so `criteria` never imports a higher tier.
- **The `facts` section** becomes the snapshot builder: it runs providers and criteria stratum by stratum (file kinds → provenance, ownership → risk tier → fast path, readiness) and materializes results.
- **Consumers**: `ranking` (views, groups, ranking flags), `focus` (urgency), `auto-review` (triggers), `actions` (bulk pre-filter plus floor), and `facts` itself (risk, detectors, fast path).
- Log namespace `prdash:criteria:*`; e2e suite `e2e/criteria/` (editor, preview, import, explanation) plus the consumers' own suites.

### 5.6 Which extension points become data and which stay code

| Former extension point | Becomes | Why |
|---|---|---|
| Auto-review rule | **data** (`auto-review` criteria); the code contract is dropped | triggers are conditions over events and facts |
| Urgency criterion | **data** for PR criteria; code stays only for **system alert sources** (credential expiry, worker down, canary failed) | system items are not PR facts |
| Views, groups, risk tiers, agent detectors, bulk pre-filters | **data** (they were internal registries) | owner requirement |
| Ranking signal | **stays code** for the nine scoring functions (continuous, e.g. age against p75); users add `ranking-flag` criteria (`when` → `points`) | scores are functions, not conditions |
| Focus reason | **stays code** (five fixed reasons with their own cards and actions); conditions such as "Your PR needs you" pills may use built-in criteria | reasons are product vocabulary, not tunable |
| Source connector, review engine, notification channel | **stay code** | I/O |
| Settings key | **stays code**, plus the new collection type | |
| Theme pack | stays data (JSON Schema) | |
| **New: fact provider** | **code** contract, versioned with the catalog | the only way to add a new fact |
| **New: criteria operators** | **code**, versioned with `schemaVersion` | |

### 5.7 Performance (about 500 PRs per sync)

- **Incremental by default.** Only PRs touched by a change event are re-evaluated; a steady-state poll touches a handful. An index `factId → criteria that use it` limits re-evaluation to the affected criteria.
- **Full re-evaluation** happens on a settings change (AC-F02-2.2) or a pack import: about 500 PRs × ~60 criteria × ≤ 64 nodes. With compiled closures this is a few million cheap operations. **Budget: under 50 ms in the worker**, with a Vitest benchmark as the fitness check (AC-F00-6.2).
- **The hot path is file quantifiers** on huge PRs (2,000 files, F06). `file.kind` and per-glob match bitsets are computed **once per revision** in stratum 1 and cached, so `allFiles`/`anyFile` become bitset tests. Globs are precompiled with picomatch.
- **Time facts.** On `clock.tick`, only criteria that use time facts are re-evaluated. Duration conditions can also return their next transition instant ("becomes true at 14:00"), so the worker schedules instead of polling.
- **Materialized results.** `criteria_results(prKey, viewer, criterionId, version, result)` is upserted per evaluation. UI views and counts (AC-F02-3.1, AC-F03-1.9) are indexed SELECTs in the service, well inside the 100 ms render budget (AC-F02-5.1). Traces are not stored; "Why?" recomputes one PR with `explain`.

## 6. Change-event pipeline

**Process model under PM2.** `prdash-service` (HTTP/WS, user writes: drafts, viewed marks, settings, actions) and `prdash-worker` (scheduler, sync, event consumers, agent-run queue, digest, housekeeping). SQLite in WAL mode with `busy_timeout` is the only bus: the service enqueues jobs (`Sync now`, manual runs, bulk runs) into `jobs`; the worker writes `events`; the service tails `events.seq` (≈250 ms) and pushes `invalidate{prKeys, seq}` over the WebSocket. No PM2 IPC, so `dev.ts` (single process) behaves identically and the same tables are the hosted seam. Sync writes in short per-PR transactions so the service never waits.

**External event kinds** (sync; AC-F01-2.4 requires exactly one per occurrence): `pr.opened`, `pr.pushed` (forcePush flag), `comment.added`, `mention.received`, `review.requested`, `vote.changed`, `check.changed`, `pr.merged`, `pr.closed`. Also needed by other epics but missing from F01: `pr.reopened` (F14 reopens), `pr.updated` (title, base, labels), `reviewer.removed`, `thread.resolved`, `policy.changed` (F05 edge), `pr.moved` (transfer), `pr.discovered` (first sight on initial sync).

**Internal events**: `run.queued|started|completed|failed|skipped|stale`, `pr.raised`, `finding.feedback`, `action.succeeded|failed`, `settings.changed`, `credential.status.changed`, `sync.cycle.completed|partial`, `clock.tick` (each minute), `snooze.woke`.

| Consumer | Reacts to | Effect |
|---|---|---|
| facts | pr.*, check, vote, policy, settings.changed | recompute provenance, risk, readiness, ownership |
| review | pr.pushed | reset ViewedMark where content hash changed (AC-F06-2.3); approval-predates flag (AC-F05-2.5) |
| agent-runner | pr.pushed during run | mark run stale, requeue (F09 edge) |
| auto-review | pr.opened, pr.pushed, review.requested | match rules, enqueue one run per PR+revision |
| focus | all, clock.tick | reasons, urgency, snooze wake (bot comments excluded via facts), hide expiry |
| ranking | all, settings.changed, clock.tick | rescore changed PRs; age signals need ticks |
| workspace | pr.merged, pr.closed, clock.tick | worktree cleanup (AC-F09-4.7) |
| metrics | external events (platform timestamps) | samples |
| notifications | pr.raised, mention.received, critical changes, clock.tick | opt-in alerts, digest |
| service | everything | Activity entries, WS invalidation |

**Ordering.** Global order is the ingest `seq` (autoincrement). Each consumer keeps a cursor in `cursors` and processes strictly in `seq` order, at least once. Metrics order by platform timestamp, never local time (F01 clock-skew edge).

**Idempotency.** Each event has a unique key: `push:prKey:headSha`, `comment:platformId`, `vote:prKey:reviewer:value:platformTs`, `check:id:state:completedAt`, etc. `INSERT … ON CONFLICT DO NOTHING` makes repeated polls and overlapping searches (AC-F01-1.3) emit once. Consumers with side effects dedupe on their own keys: run key = prKey + revision + rule-set hash; notification key = kind + subject + day; nudge key = PR + reviewer + day.

**Replay.** Derivations recompute from current state, so resetting a cursor is safe. Side-effecting consumers are protected by their keys. `Simulate` (AC-F10-3.2) and cost estimates (AC-F09-3.2) are a **dry-run replay** of the last 30 days of events through the rule matcher. This is one mechanism, not two.

**Initial sync.** The first poll of a source emits `pr.discovered` with `backfill=true`, never `pr.opened`. Otherwise connecting a source would auto-review every open PR and blow the $5/day cap (AC-F09-3.1).

**Worker crash recovery (PM2 restart).** Runs in `reviewing` hold a lease; on start the worker kills orphaned engine process groups, requeues expired leases, and prunes worktrees not in the registry. A worker heartbeat row lets the UI say "background worker not running".

## 7. Traceability

### 7.1 Epic → sections

| Epic | Primary section(s) | Also touches |
|---|---|---|
| F00 Architecture | all (contracts, checks) | `packages/contracts`, CI |
| F01 Sources and sync | sync, connectors | credentials, storage, shell (chip) |
| F02 Full queue and ranking | ranking | facts, conversations, metrics (p75), directory, shell |
| F03 Focus | focus | ranking, facts (ownership), conversations, credentials, actions, notifications, directory |
| F04 Provenance and ownership | facts | actions (assign owner, auto-close), review (owner can't approve) |
| F05 Readiness and actions | actions, facts (readiness) | review (approval policy), shell (open in source) |
| F06 In-app review | review | workspace, connectors, actions, agent-runner |
| F07 Conversations | conversations | actions, agent-runner (findings) |
| F08 Grouping and bulk | ranking (grouping), actions (bulk) | facts (content check), agent-runner |
| F09 Agentic review | agent-runner, workspace | settings, credentials, metrics |
| F10 Auto-review rules | auto-review | agent-runner, focus, notifications |
| F11 Settings | settings | every section (keys) |
| F12 Credentials | credentials | connectors, workspace, focus (system item) |
| F13 Storage and service | storage, service | settings (export) |
| F14 Team health and pilot | metrics | sync (backfill), directory |
| F15 Notifications | notifications | actions (nudge), focus |
| F16 Theming | theming | shell, settings, service (pack file) |

AC-F00-1.2 and issue #102 say "F01–F15"; F16 exists and must be in the table.

### 7.2 Orphans (behaviour with no owner or no AC)

| Orphan | Where it appears | Proposal |
|---|---|---|
| **Teams and identity** (who is "me" on each source, the same human on GitHub and ADO, team ↔ repos, review load) | F02 "my teams", AC-F02-3.2 team p75, AC-F03-2.1/6.4/6.5, AC-F04-1.2, AC-F08-1.1, F14 edge "team mixes GitHub and ADO" | `directory` section + an ADR; add ACs to F01 or a new epic |
| **Activity log** | constitution XI | `service`; add ACs to F13 |
| **Fast path definition and content check** | F02 view, F10 rule 3, principle I/II, AC-F08-3.2 (M4 only) | `fast-path` criteria plus the code floor in `facts` (§5.4), with an AC on F04 or F02 at M1 |
| **Settings with no key or tab**: ranking weights, SLA, size budget, business-hours calendar, p75 default, polling interval, exclusions, agent-detection rules, slot cap, away backup, digest time, quiet hours, notification kinds, retention | F02, F03, F04, F13, F14, F15; F11's key list and eight tabs cover none of them | Each section declares its keys; F11 gains tabs (Sources and sync, Ranking, Provenance, Notifications) |
| Follow-ups you promised; Remind me | F03 behaviour, no AC | focus; add AC or drop |
| Request split; Re-run (failed) checks | F08 and F03 behaviour, no AC | actions; needs connector capability (GitHub can only re-run Actions checks, principle VI) |
| Diagnostics bundle | F00 quality attributes, SC-F12-1 | service; needs an AC |
| Version in Settings | AC-F00-6.1 | service + shell |

### 7.3 Conflicts

| # | Conflict | ACs | Severity |
|---|---|---|---|
| C1 | Away mode routes new requests to a backup automatically: a reviewer change on the platform with no click (principle IV) | AC-F03-6.6 vs constitution IV, ADR-0004 | **Critical** |
| C2 | Approve gate differs: constitution I and F06 say "every file viewed"; F05 also requires green required checks | AC-F05-2.2 vs AC-F06-2.1 | High |
| C3 | AI state: a run queued behind a limit is "shown as skipped" though "queued" is its own state; a stale run (F09 edge) has no state | AC-F09-3.4, AC-F09-1.1, principle II | High |
| C4 | Showing "lowest load on Billing, 2 open" for a named teammate is per-person load; VIII says load at team level only | AC-F03-6.4/6.5, AC-F08 Assign reviewer vs VIII, AC-F14-2.2 | Medium |
| C5 | Digest "email" and later Teams/Slack add network destinations; ADR-0002 allows only GitHub, ADO and the AI engine | F16 edge, F15 "Later" vs ADR-0002 | Medium |
| C6 | Nudge is "activity-aware" (no nudge while the reviewer has a review in progress): another user's in-progress review is not visible to a standalone tool | AC-F15-2.2 vs standalone constraint | Medium |
| C7 | F14 needs merged/closed PR history (12 weeks, reopens, reverts); F01 syncs open PRs only. Review depth per 100 lines for a team can't be measured from one user's machine | AC-F14-1.1, 2.1 vs F01 | Medium |
| C8 | "Engine reads my local clone" holds only for agentic CLIs; HTTP engines (local LLM, Azure OpenAI) and PR-Agent can't. "No network" for `claude -p` means its tools, not the process | F09 US1, AC-F09-4.4 | Medium |
| C9 | Retention deletes runs older than N days, but feedback and model comparisons and the 30-day acted-on rate need them; "history" is undefined | AC-F13-3.1 vs AC-F09-2.3, F14 | Low |
| C10 | "Strictest model and prompt" when rules overlap has no ordering | F10 edge | Low |
| C11 | Dismiss (F07), Noise (F09) and "dismissed" (F14) are three vocabularies; "acted on" is undefined | AC-F07-1.5, AC-F09-2.2, F14 | Low |

### 7.4 Milestone inversions

| Needed at | Needs | Scheduled | Proposal |
|---|---|---|---|
| F02 M1: p75 signal and Past p75 view | metrics, teams | F14 M5 | metrics core and `directory` in M1; F14 adds the UI |
| F03 M1: reply from card (AC-F03-3.2), merge (AC-F03-4.2), Not me (AC-F03-6.4); F04 M1 Assign owner (AC-F04-2.2) | the write path | F05 M2 | `actions` core in M1, or move those ACs to M2 |
| F02 M1 fast-path view; F10 M3 rule 3 | content check | F08 M4 | content check in `facts` at M1 |
| F06 M2 since-last-review on GitHub via `git range-diff` | clones | F09 M3 | M2 compares file content via the API; range-diff is an optimization once `workspace` lands |
| F09 M3 acted-on rate "from the same data Team health uses" | metrics | F14 M5 | metrics query in M3 |

### 7.5 Duplications (one owner each)

- **Approval policy**: AC-F04-2.3, AC-F05-2.1, 2.2, AC-F06-2.1, 2.2, AC-F08-3.1–3.4 → one `review/domain/approval-policy.ts`, enforced again server-side in `actions`.
- **Confirmation model**: AC-F03-6.4, AC-F05-2.3, AC-F06-2.2, AC-F08-2.2, AC-F15-2.1 → `actions`.
- **Merge / auto-merge**: AC-F03-4.2, AC-F05-2.4, F08 bulk.
- **Reviewer changes**: Not me hand-off (AC-F03-6.4), Reassign (F05), Assign reviewer (F08), Assign owner (AC-F04-2.2 + F08) → one command family.
- **Post finding + feedback**: AC-F07-1.5, AC-F09-2.1, 2.2 (+ F06 behaviour).
- **Credential expiry Critical item**: AC-F03-1.8 = AC-F12-4.2.
- **Export**: AC-F11-4.1 and AC-F13-3.2.
- **Whose-turn**: defined in AC-F07-1.3, consumed by the F02 signal and F03 mention/your-PR reasons. One function in `conversations/domain`.
- **Snooze**: F03, F05, F08 bulk. **Readiness**: F02 view, F03 pill, AC-F05-1.1, F15 kind. **SLA**: F02, AC-F03-4.1, AC-F14-1.3, AC-F15-2.1, with no settings key.
- **Connector contract scope**: F00 lists writes as "votes, comments, merges"; the epics need about 12 write kinds (see the sketch in §4).

## 8. Proposed ADRs and open questions

### Proposed ADRs

1. **ADR-0007 Sections, tiers and the dependency rule.** The app is the 21 sections in §1 with tiers; cross-section imports go through `index.ts`; `domain/` is pure; capabilities (SQLite, processes, secrets, platform writes) are confined. Enforced by dependency-cruiser generated from `tiers.json`, plus ESLint/stylelint. Satisfies AC-F00-1.1, 5.1–5.3 and constitution X.
2. **ADR-0008 Process model: PM2 with service and worker, SQLite as the bus.** One `server` package with `service`, `worker` and `dev` entry points; jobs and events tables replace IPC; leases and heartbeats for crash recovery; pino JSON logs to stdout with redaction in the logger, PM2 log rotation; `npx prdash` starts PM2 through its API. Options considered: single process, worker threads, separate `worker/` package.
3. **ADR-0009 Change-event pipeline.** Snapshot state plus an append-only event log (not event sourcing); idempotency keys; per-consumer cursors; `clock.tick`; `backfill` flag on first sync; dry-run replay powers Simulate and estimates.
4. **ADR-0010 One write path.** Every platform write is an `Action` bound to a click id from the UI, validated server-side (approval policy, bulk cap of 5, eligibility); only `actions` can import the connector write port; every action becomes an Activity entry. Makes principles I and IV structural (AC-F00-4.2, SC-F05-1).
5. **ADR-0011 Extension registry and contract versioning.** Built-in only in v1; static registration in one file; semver major/minor check at register; API Extractor reports gate version bumps (AC-F00-2.4); extensions contribute their settings keys.
6. **ADR-0012 Derived PR facts.** Risk, provenance, ownership, readiness and fast path are computed in `facts` from platform data, stratum by stratum, never from AI output; ranking and Focus consume facts plus a raise-only AI view.
7. **ADR-0016 Declarative criteria engine.** Views, groups, urgency, auto-review triggers, risk tiers, agent detectors, fast path and bulk pre-filters are versioned JSON criteria over a versioned fact catalog, stored as a settings collection merged per item through the cascade, shared as rule packs. Constitution floors are code applied after criteria; `ai.*` facts are rejected by the validator for guarded kinds. Options considered: code-only registries (today's draft), a general rules engine (json-rules-engine, CEL, JSONLogic: rejected for weak typing and explanations, or no three-valued logic), and SQL-backed views (rejected: no per-scope resolution or explanations).
8. **ADR-0013 Directory: people, identities and teams.** App-defined teams seeded from platform teams/groups; person linking across sources; load computed from visible review requests and shown at team level.
9. **ADR-0014 Diff and file content source.** API first (works with no clone), local clone when present; content hashes for viewed marks and since-last-review on both platforms.
10. **ADR-0015 Hosted seam.** Every query takes a `Viewer` (no global "me"); `storage` repositories, the event log and the jobs table are the ports a hosted mode would replace; the metrics export format is versioned. Nothing is built for it now.
11. **ADR-0002 amendment: network destinations.** Each notification channel declares its destinations; any destination beyond the platforms and the AI engine needs an explicit Global opt-in.

### Open questions for the owner (ranked)

1. **Away mode (C1):** make "route to backup" a prompted one-click action per request, or local-only (nothing posted)? As written, AC-F03-6.6 breaks principle IV.
2. **Teams and identity:** where do teams come from (platform teams/groups, app-defined, or both), and which epic owns them? Five epics depend on it.
3. **Milestones (§7.4):** pull the `actions` core, metrics p75, the content check and `directory` into M1, or move the dependent ACs later?
4. **Approve gate (C2):** do failing required checks block Approve? Constitution I doesn't say so.
5. **AI states (C3):** add "stale" and keep "queued (runs at hh:mm)" distinct from "skipped"? That is a principle II wording change.
6. **Initial sync:** confirm that existing PRs found on first connect do not trigger auto-review.
7. **Per-person load (C4):** is naming the lowest-load teammate allowed under VIII?
8. **Digest and channels (C5):** desktop only in phase 1? If email or Teams come later, ADR-0002 changes.
9. **F14 history (C7):** backfill closed PRs (more rate budget), and drop or redefine team review depth?
10. **Viewed marks:** local only, or mirrored to GitHub's "viewed" state? Mirroring is a platform write.
11. **Section granularity:** 19 server and 2 web sections, with integration suites (not Playwright) for backend-only sections. Acceptable under constitution X?
12. **Constitution VII amendment for the criteria engine:** urgency criteria and auto-review rules move from code contracts to data; fact providers and criteria operators become the code extension points. Accept the MINOR amendment? Also: may a scope **replace** `when` entirely (Advanced), or only override params and enabled?
13. **PM2 specifics:** with a per-launch token, a PM2 restart invalidates open tabs. Re-open with `prdash open`, or keep a token per PM2 start in a 0600 file? Is PM2 on Windows a supported target?
