// The fact catalogue (ADR-0014, F17 T001): every fact a criterion may read, defined once, with its type, origin, stratum,
// owner section and platform support. It is the vocabulary packs and the editor are validated against, so it exists before
// the sections that fill each fact do (ADR-0014 amendment, "Central catalogue"): a provider declares the ids it fills and a
// contract test ties each declaration to the entry here. A fact is deprecated by marking it here, never removed. Pure data.

import { FACT_CATALOG_VERSION, type FactDefinition, type FactType } from '@prdash/contracts';

type Platform = 'github' | 'ado';
const BOTH: readonly Platform[] = ['github', 'ado'];

interface Spec {
  type: FactType;
  label: string;
  description: string;
  example: unknown;
  section: string;
  /** 0 platform, 1 derived from level 0, 2 readiness and risk, 3 the fast path, 4 AI. Default 0. */
  stratum?: 0 | 1 | 2 | 3 | 4;
  origin?: FactDefinition['origin'];
  enumValues?: readonly string[];
  unit?: string;
  viewer?: boolean;
  platforms?: readonly Platform[];
  perFile?: boolean;
}

const FILE_KINDS = ['source', 'test', 'docs', 'generated', 'lockfile', 'manifest', 'ci-config', 'install-script', 'binary', 'migration'] as const;

const SPECS: Readonly<Record<string, Spec>> = {
  // pr (sync, level 0)
  platform: { type: 'enum', enumValues: ['github', 'ado'], label: 'Platform', description: 'Where the PR lives: GitHub or Azure DevOps.', example: 'github', section: 'facts' },
  repo: { type: 'string', label: 'Repository', description: 'The repository as org/name (GitHub) or project/name (Azure DevOps). Matched with glob.', example: 'acme/api', section: 'facts' },
  baseBranch: { type: 'string', label: 'Target branch', description: 'The branch the PR merges into. Matched with glob.', example: 'main', section: 'facts' },
  headBranch: { type: 'string', label: 'Source branch', description: 'The branch the PR comes from. Matched with glob.', example: 'dependabot/npm_and_yarn/x', section: 'facts' },
  labels: { type: 'string[]', label: 'Labels', description: 'The labels on the PR (GitHub labels, Azure DevOps tags).', example: ['do-not-merge'], section: 'facts' },
  isDraft: { type: 'bool', label: 'Draft', description: 'The PR is a draft.', example: false, section: 'facts' },
  createdAt: { type: 'int', unit: 'ms', label: 'Opened at', description: 'When the PR was opened, UTC milliseconds.', example: 1766000000000, section: 'facts' },
  age: { type: 'duration', label: 'Age', description: 'Time since the PR was opened.', example: '3 days', section: 'sync', origin: 'derived' },
  'commits.trailers': { type: 'string', label: 'Commit trailers', description: 'The trailer lines of the PR commits (for example Co-Authored-By), each led by a newline, so a literal that starts with a newline matches at the start of a line only. Matched with containsAny on literal text.', example: 'Co-Authored-By: Claude', section: 'facts' },
  // work item (sync)
  'workItem.linked': { type: 'bool', label: 'Linked work item', description: 'The PR is linked to a work item or a closing issue.', example: true, section: 'sync' },
  'workItem.priority': { type: 'int', label: 'Work item priority', description: 'The linked work item priority, 1 the most urgent. GitHub has no such field: unknown there.', example: 1, section: 'sync', platforms: ['ado'] },
  'workItem.tags': { type: 'string[]', label: 'Work item tags', description: 'The tags of the linked work item.', example: ['incident'], section: 'sync', platforms: ['ado'] },
  'workItem.isIncident': { type: 'bool', label: 'Incident work item', description: 'The linked work item is an incident. GitHub has no such field: unknown there.', example: false, section: 'sync', platforms: ['ado'] },
  // size (sync)
  'size.files': { type: 'int', label: 'Changed files', description: 'The number of files the PR changes.', example: 12, section: 'sync' },
  'size.linesChanged': { type: 'int', unit: 'lines', label: 'Changed lines', description: 'Lines added plus lines deleted.', example: 240, section: 'sync' },
  'size.overBudget': { type: 'bool', label: 'Over the size budget', description: 'More changed lines than the size budget setting for the PR scope.', example: false, section: 'sync' },
  // checks and approvals (sync). Until sync has a provider of its own, `facts.readiness` fills `checks.required`, `checks.failingNames`, the `approvals.*` counts
  // and `workItem.linked` from `readinessOf` (F05 T007), so a criterion, the queue and the checklist read one answer.
  'checks.required': { type: 'enum', enumValues: ['passing', 'failing', 'pending', 'none'], label: 'Required checks', description: 'The state of the required checks: GitHub required status checks, Azure DevOps policies. none: nothing is required.', example: 'passing', section: 'sync' },
  'checks.failingNames': { type: 'string[]', label: 'Failing checks', description: 'The names of the required checks that fail.', example: ['build'], section: 'sync' },
  'approvals.count': { type: 'int', label: 'Approvals', description: 'Approvals the PR has.', example: 1, section: 'sync' },
  'approvals.required': { type: 'int', label: 'Approvals required', description: 'Approvals branch protection or branch policy requires.', example: 2, section: 'sync' },
  'approvals.remaining': { type: 'int', label: 'Approvals remaining', description: 'Approvals still needed to meet the requirement.', example: 1, section: 'sync' },
  'approvals.changesRequested': { type: 'bool', label: 'Changes requested', description: 'A reviewer has requested changes.', example: false, section: 'sync' },
  'approvals.viewerIsLastRequired': { type: 'bool', label: 'Your approval is the last one', description: 'You are the last approval the PR needs.', example: true, section: 'sync', viewer: true },
  'approvals.viewerApprovalStale': { type: 'bool', label: 'Your approval is stale', description: 'You approved, then the PR changed after your approval.', example: false, section: 'sync', viewer: true },
  // reviewers (sync)
  'reviewers.viewerRequested': { type: 'bool', label: 'You are a requested reviewer', description: 'You, or a team you are in, are a requested reviewer.', example: true, section: 'sync', viewer: true },
  'reviewers.teamRequested': { type: 'bool', label: 'A team of yours is requested', description: 'A team you are in is a requested reviewer.', example: false, section: 'sync', viewer: true },
  'reviewers.rerequestCount': { type: 'int', label: 'Re-requests', description: 'How many times a review was requested of you again.', example: 0, section: 'sync', viewer: true },
  'reviewers.nudgeCount': { type: 'int', label: 'Nudges', description: 'How many times someone nudged you about this PR.', example: 0, section: 'sync', viewer: true },
  // event (sync, triggers only)
  'event.kind': { type: 'enum', enumValues: ['pr.opened', 'pr.pushed', 'review.requested'], label: 'Event', description: 'The event that triggered an auto-review rule.', example: 'pr.opened', section: 'sync' },
  'event.forcePush': { type: 'bool', label: 'Force push', description: 'The event was a force push.', example: false, section: 'sync' },
  'event.backfill': { type: 'bool', label: 'Backfill', description: 'The event comes from a backfill of old PRs, not from something that just happened.', example: false, section: 'sync' },
  // files (facts, level 1)
  files: { type: 'file-list', label: 'Changed files', description: 'The files the PR changes. Test them with anyFile, allFiles or noFile and the file.* facts.', example: [], section: 'facts', stratum: 1, origin: 'derived' },
  'file.path': { type: 'string', label: 'File path', description: 'The path of one changed file. Per file: use inside anyFile, allFiles or noFile. Matched with glob.', example: 'src/app.ts', section: 'facts', stratum: 1, origin: 'derived', perFile: true },
  'file.status': { type: 'enum', enumValues: ['added', 'modified', 'removed', 'renamed'], label: 'File status', description: 'What the PR does to one changed file. Per file.', example: 'modified', section: 'facts', stratum: 1, origin: 'derived', perFile: true },
  'file.lines': { type: 'int', unit: 'lines', label: 'File lines changed', description: 'Lines added plus deleted in one file. Per file.', example: 40, section: 'facts', stratum: 1, origin: 'derived', perFile: true },
  'file.kind': { type: 'enum', enumValues: FILE_KINDS, label: 'File kind', description: 'What a changed file is, from path rules. Per file: use inside anyFile, allFiles or noFile.', example: 'docs', section: 'facts', stratum: 1, origin: 'derived', perFile: true },
  // content check (facts, level 1)
  'content.newInstallScripts': { type: 'bool', label: 'New install scripts', description: 'The PR adds or changes an install or postinstall script in a manifest.', example: false, section: 'facts', stratum: 1, origin: 'derived' },
  'content.newDependencies': { type: 'int', label: 'New dependencies', description: 'Dependencies the PR adds to a manifest.', example: 0, section: 'facts', stratum: 1, origin: 'derived' },
  'content.ciConfigChanged': { type: 'bool', label: 'CI or permissions changed', description: 'The PR changes a CI workflow or its permissions.', example: false, section: 'facts', stratum: 1, origin: 'derived' },
  'content.flags': { type: 'string[]', label: 'Content flags', description: 'The codes of every content-check flag raised (install-script, lockfile-without-manifest, binary, generated, ci-config, secret-like).', example: ['binary'], section: 'facts', stratum: 1, origin: 'derived' },
  // author (facts, directory)
  'author.type': { type: 'enum', enumValues: ['human', 'bot', 'agent'], label: 'Author type', description: 'Who wrote the PR: a person, a bot such as Dependabot, or a coding agent. Set by the agent-detector criteria.', example: 'human', section: 'facts', stratum: 1, origin: 'derived' },
  'author.accountKind': { type: 'enum', enumValues: ['person', 'service', 'bot'], label: 'Author account kind', description: 'What the platform says the author account is: a person, a service account or a bot. The input of the agent detectors and of the accountable-human rule.', example: 'person', section: 'facts' },
  assignees: { type: 'ref[]', label: 'Assignees', description: 'The logins of the accounts assigned to the PR. Unknown where the platform has no assignee (Azure DevOps).', example: ['octocat'], section: 'facts', platforms: ['github'] },
  'author.login': { type: 'string', label: 'Author login', description: 'The login of the PR author.', example: 'octocat', section: 'facts' },
  'author.agentName': { type: 'string', label: 'Agent name', description: 'The agent that wrote the PR, when the author type is agent.', example: 'copilot', section: 'facts', stratum: 1, origin: 'derived' },
  'author.agentRule': { type: 'ref', label: 'Agent rule matched', description: 'The id of the agent-detector criterion that decided the agent name.', example: 'agent.copilot', section: 'facts', stratum: 1, origin: 'derived' },
  'author.accountableHuman': { type: 'ref', label: 'Accountable human', description: 'The person accountable for an agent PR. Empty for an unowned agent PR.', example: 'p-1', section: 'facts', stratum: 1, origin: 'derived' },
  'author.team': { type: 'ref', label: 'Author team', description: 'The team the author belongs to. Needs a credential that can read teams.', example: 'platform', section: 'directory', stratum: 1, origin: 'derived' },
  'author.isViewer': { type: 'bool', label: 'You wrote it', description: 'You are the author.', example: false, section: 'directory', stratum: 1, origin: 'derived', viewer: true },
  // ownership (facts)
  owners: { type: 'ref[]', label: 'Owners', description: 'The owners of the files the PR changes.', example: ['team-a'], section: 'facts', stratum: 1, origin: 'derived' },
  'ownership.viewerOwns': { type: 'bool', label: 'You own a changed file', description: 'You, or a team you are in, own at least one changed file.', example: true, section: 'facts', stratum: 1, origin: 'derived', viewer: true },
  'ownership.ownedFiles': { type: 'int', label: 'Files you own', description: 'How many changed files you own.', example: 2, section: 'facts', stratum: 1, origin: 'derived', viewer: true },
  // conversation
  'threads.unresolved': { type: 'int', label: 'Unresolved threads', description: 'Review threads not yet resolved.', example: 0, section: 'conversations', stratum: 1, origin: 'derived' },
  'threads.waitingOnViewer': { type: 'int', label: 'Threads waiting on you', description: 'Threads where the next reply is yours.', example: 0, section: 'conversations', stratum: 1, origin: 'derived', viewer: true },
  'mentions.unansweredOfViewer': { type: 'int', label: 'Mentions of you unanswered', description: 'Mentions of you you have not answered.', example: 0, section: 'conversations', stratum: 1, origin: 'derived', viewer: true },
  // review
  'review.allFilesViewed': { type: 'bool', label: 'You viewed every file', description: 'You have viewed every changed file at its current content.', example: false, section: 'review', stratum: 1, origin: 'derived', viewer: true },
  // relations (facts)
  'relations.blocksCount': { type: 'int', label: 'PRs this blocks', description: 'How many other PRs wait on this one.', example: 0, section: 'facts', stratum: 1, origin: 'derived' },
  'relations.isStackBase': { type: 'bool', label: 'Base of a stack', description: 'Other PRs in a stack are based on this one.', example: false, section: 'facts', stratum: 1, origin: 'derived' },
  // time (metrics, facts)
  'wait.onViewer': { type: 'duration', label: 'Waiting on you', description: 'How long the PR has waited on you, in business hours.', example: '2 days', section: 'metrics', stratum: 1, origin: 'derived', viewer: true },
  'wait.vsTeamP75': { type: 'ratio', label: 'Wait against team p75', description: 'The wait divided by the team p75 pickup time. Over 1 is past the p75. Unknown for a team with no p75 yet.', example: 1.4, section: 'metrics', stratum: 1, origin: 'derived', viewer: true },
  'wait.vsSla': { type: 'ratio', label: 'Wait against the SLA', description: 'The wait divided by the review SLA.', example: 0.5, section: 'metrics', stratum: 1, origin: 'derived', viewer: true },
  'team.p75': { type: 'duration', label: 'Team p75 pickup time', description: 'The team p75 time to first review. Unknown until the team has history.', example: '24 hours', section: 'metrics', stratum: 1, origin: 'derived' },
  'autoClose.in': { type: 'duration', label: 'Auto-close in', description: 'Time until an unowned agent PR auto-closes.', example: '6 hours', section: 'facts', stratum: 1, origin: 'derived' },
  // readiness (facts, level 2): filled by `facts.readiness`, except `readiness.autoMergeOn` (not in M1)
  'readiness.conflict': { type: 'bool', label: 'Merge conflict', description: 'The PR has a merge conflict.', example: false, section: 'facts', stratum: 2, origin: 'derived' },
  'readiness.mergeable': { type: 'bool', label: 'Mergeable', description: 'The platform says the PR can be merged.', example: true, section: 'facts', stratum: 2, origin: 'derived' },
  'readiness.ready': { type: 'bool', label: 'Ready to merge', description: 'What the platform would need to merge it: every requirement it has is met. Unknown when the rules for the branch cannot be read.', example: true, section: 'facts', stratum: 2, origin: 'derived' },
  'readiness.autoMergeOn': { type: 'bool', label: 'Auto-merge on', description: 'Auto-merge is enabled on the PR.', example: false, section: 'facts', stratum: 2, origin: 'derived' },
  // defined by criteria
  'risk.tier': { type: 'enum', enumValues: ['high', 'medium', 'low'], label: 'Risk tier', description: 'The highest tier any matching risk-tier criterion gives, whatever the order of the rules. AI never sets or lowers it.', example: 'low', section: 'facts', stratum: 2, origin: 'criteria' },
  'risk.matchedPath': { type: 'string', label: 'Risk rule matched path', description: 'The first changed path that matched the risk rule. Absent when the rule matched on content, not on a path.', example: 'infra/prod.tf', section: 'facts', stratum: 2, origin: 'derived' },
  'risk.ruleMatched': { type: 'ref', label: 'Risk rule matched', description: 'The id of the risk-tier criterion that set the tier.', example: 'risk.low', section: 'facts', stratum: 2, origin: 'criteria' },
  'fastPath.eligible': { type: 'bool', label: 'On the fast path', description: 'The fast-path criterion matches and no floor refuses. AI findings can only remove a PR from it.', example: true, section: 'facts', stratum: 3, origin: 'criteria' },
  // ai (quarantined)
  'ai.state': { type: 'enum', enumValues: ['findings', 'none', 'not-run', 'skipped'], label: 'AI state', description: 'What the AI review found: findings, none, not run, or skipped. Never "clean".', example: 'none', section: 'agent-runner', stratum: 4, origin: 'ai' },
  'ai.highestSeverity': { type: 'enum', enumValues: ['high', 'medium', 'low'], label: 'Highest AI severity', description: 'The highest severity among open AI findings.', example: 'high', section: 'agent-runner', stratum: 4, origin: 'ai' },
  'ai.openFindings': { type: 'int', label: 'Open AI findings', description: 'AI findings not yet dismissed or posted.', example: 0, section: 'agent-runner', stratum: 4, origin: 'ai' },
  'ai.raised': { type: 'bool', label: 'Raised by AI', description: 'AI findings raised the PR in the queue.', example: false, section: 'agent-runner', stratum: 4, origin: 'ai' },
};

/** Every fact, in id order, as the contract defines it. */
export const FACT_CATALOGUE: readonly FactDefinition[] = Object.entries(SPECS)
  .map(([id, s]): FactDefinition => ({
    id,
    type: s.type,
    ...(s.enumValues === undefined ? {} : { enumValues: s.enumValues }),
    ...(s.unit === undefined ? {} : { unit: s.unit }),
    label: s.label,
    description: s.description,
    example: s.example,
    origin: s.origin ?? 'platform',
    stratum: s.stratum ?? 0,
    section: s.section,
    viewerRelative: s.viewer === true,
    platforms: s.platforms ?? BOTH,
    ...(s.perFile === true ? { perFile: true } : {}),
  }))
  .sort((a, b) => (a.id < b.id ? -1 : 1));

export { FACT_CATALOG_VERSION };

const BY_ID = new Map(FACT_CATALOGUE.map((f) => [f.id, f]));
export const factDefinition = (id: string): FactDefinition | undefined => BY_ID.get(id);
export const catalogueIds = (): ReadonlySet<string> => new Set(BY_ID.keys());
