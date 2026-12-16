import type { FactsResult, PrFacts, ReviewFactsSource } from '../domain/facts.js';

/**
 * A `ReviewFactsSource` over a mock scenario file (mocks/scenarios/*.json): the same data the mock GitHub and Azure DevOps
 * servers serve, read in place, so the baseline is proven against the mocks without a network. The synced data replaces it
 * through the same port. Everything here is synthetic.
 *
 * What the scenarios do not carry, the facts leave null and the coverage line says so: commits (so no PR cycle time),
 * and on Azure DevOps the line counts (they need a local clone) and the push history behind review rounds.
 */
interface GhReview { user: string; state: string; body?: string; submittedAt: string }
interface GhComment { user: string; createdAt: string }
interface GhFile { filename: string; additions?: number; deletions?: number }
interface GhPr {
  number: number; title: string; author: string; headRef: string; createdAt: string; state?: string; merged?: boolean; mergedAt?: string; closedAt?: string; draft?: boolean;
  labels?: string[]; files?: GhFile[]; reviews?: GhReview[]; reviewComments?: GhComment[]; issueComments?: GhComment[];
}
interface AdoComment { author: string; content: string; publishedDate: string; commentType?: string }
interface AdoPr {
  id: number; title: string; createdBy: string; sourceBranch: string; creationDate: string; closedDate?: string; status?: string; isDraft?: boolean; labels?: string[];
  threads?: { comments: AdoComment[] }[]; iterations?: { createdDate: string; reason: string }[];
}
interface ScenarioJson {
  users?: { login: string; type?: string }[];
  repos?: { org: string; name: string; prs: GhPr[] }[];
  ado?: { org: string; identities?: { key: string; type?: string }[]; projects: { name: string; repos: { name: string; prs: AdoPr[] }[] }[] };
}

const LOCKFILE = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|poetry\.lock|Gemfile\.lock|go\.sum)$|(^|\/)(vendor|dist|node_modules)\/|\.generated\./;
const ms = (iso: string | undefined): number | null => (iso === undefined ? null : Date.parse(iso));
const earliest = (xs: readonly (number | null)[]): number | null => {
  const v = xs.filter((x): x is number => x !== null);
  return v.length === 0 ? null : Math.min(...v);
};
const isBot = (login: string): boolean => /\[bot\]$/.test(login);

function githubFacts(json: ScenarioJson): PrFacts[] {
  const out: PrFacts[] = [];
  for (const repo of json.repos ?? []) {
    for (const pr of repo.prs) {
      const human = (login: string): boolean => login !== pr.author && !isBot(login) && json.users?.find((u) => u.login === login)?.type !== 'Bot';
      const reviews = (pr.reviews ?? []).filter((r) => human(r.user));
      const inline = (pr.reviewComments ?? []).filter((c) => human(c.user));
      const talk = (pr.issueComments ?? []).filter((c) => human(c.user));
      const merged = pr.merged === true;
      const files = (pr.files ?? []).filter((f) => !LOCKFILE.test(f.filename));
      const closed = ms(pr.closedAt);
      const approvals = reviews.filter((r) => r.state === 'APPROVED');
      out.push({
        platform: 'github',
        repo: `${repo.org}/${repo.name}`,
        authorLogin: pr.author,
        authorIsBot: isBot(pr.author),
        labels: pr.labels ?? [],
        headRef: pr.headRef,
        coAuthoredByAi: false,
        state: merged ? 'merged' : pr.state === 'closed' ? 'abandoned' : 'open',
        draft: pr.draft === true,
        readyAt: Date.parse(pr.createdAt),
        readyInferred: false,
        firstCommitAt: null,
        firstReviewAt: earliest([...reviews.map((r) => ms(r.submittedAt)), ...inline.map((c) => ms(c.createdAt))]),
        firstApprovalAt: earliest(approvals.map((r) => ms(r.submittedAt))),
        mergedAt: merged ? (ms(pr.mergedAt) ?? closed) : null,
        closedAt: closed,
        humanApprovals: approvals.length,
        humanComments: inline.length + talk.length + reviews.filter((r) => (r.body ?? '').trim() !== '').length,
        changedLines: files.reduce((n, f) => n + (f.additions ?? 0) + (f.deletions ?? 0), 0),
        changedFiles: files.length,
        // The scenarios have no push history, so a round is a request for changes: an upper bound the real source replaces.
        reviewRounds: reviews.filter((r) => r.state === 'CHANGES_REQUESTED').length,
        revertedWithin30d: null,
      });
    }
  }
  return out;
}

/** A system comment `X voted -5` is the platform's record of a vote; its author is the voter. */
const voteOf = (c: AdoComment): number | null => {
  const m = /voted (-?\d+)$/.exec(c.content);
  return c.commentType === 'system' && m ? Number(m[1]) : null;
};

function adoFacts(json: ScenarioJson): PrFacts[] {
  const out: PrFacts[] = [];
  const org = json.ado?.org ?? '';
  for (const project of json.ado?.projects ?? []) {
    for (const repo of project.repos) {
      for (const pr of repo.prs) {
        const service = (k: string): boolean => json.ado?.identities?.find((i) => i.key === k)?.type === 'service';
        const human = (k: string): boolean => k !== pr.createdBy && !service(k) && !isBot(k);
        const comments = (pr.threads ?? []).flatMap((t) => t.comments);
        const talk = comments.filter((c) => c.commentType !== 'system' && human(c.author));
        const votes = comments.flatMap((c) => { const v = voteOf(c); return v !== null && human(c.author) ? [{ at: Date.parse(c.publishedDate), vote: v }] : []; });
        const approvals = votes.filter((v) => v.vote >= 5);
        const iterations = pr.iterations ?? [];
        const requested = [...votes.filter((v) => v.vote < 0).map((v) => v.at), ...talk.map((c) => Date.parse(c.publishedDate))];
        const pushes = iterations.filter((i) => i.reason === 'push' || i.reason === 'forcePush').map((i) => Date.parse(i.createdDate));
        const status = pr.status ?? 'active';
        out.push({
          platform: 'ado',
          repo: `${org}/${project.name}/${repo.name}`,
          authorLogin: pr.createdBy,
          authorIsBot: service(pr.createdBy) || isBot(pr.createdBy),
          labels: pr.labels ?? [],
          headRef: pr.sourceBranch,
          coAuthoredByAi: false,
          state: status === 'completed' ? 'merged' : status === 'abandoned' ? 'abandoned' : 'open',
          draft: pr.isDraft === true,
          readyAt: Date.parse(pr.creationDate),
          // ADO 7.1 shows no timestamp for draft -> published, and the scenarios record no earlier draft state: creation is the ready time.
          readyInferred: false,
          firstCommitAt: null,
          firstReviewAt: earliest([...votes.map((v) => v.at), ...talk.map((c) => Date.parse(c.publishedDate))]),
          firstApprovalAt: earliest(approvals.map((v) => v.at)),
          mergedAt: status === 'completed' ? ms(pr.closedDate) : null,
          closedAt: ms(pr.closedDate),
          humanApprovals: approvals.length,
          humanComments: talk.length,
          changedLines: null,
          changedFiles: null,
          reviewRounds: pushes.filter((p) => requested.some((r) => r < p)).length,
          revertedWithin30d: null,
        });
      }
    }
  }
  return out;
}

export function createScenarioFactsSource(scenario: unknown): ReviewFactsSource {
  const json = scenario as ScenarioJson;
  return {
    id: 'mock-scenario',
    load(): Promise<FactsResult> {
      return Promise.resolve({ prs: [...githubFacts(json), ...adoFacts(json)], errors: [], sourcesFailed: [] });
    },
  };
}
