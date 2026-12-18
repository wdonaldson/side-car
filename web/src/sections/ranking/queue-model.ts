// The Full queue screen's logic, without React (F02 T011 to T013): what the address says, what the service is asked for, and
// the words a row and the details use. Pure, so each rule has a unit proof.

import { count, PLATFORM_LABEL, QUEUE_VIEW_IDS, VIEW_ID_PATTERN, type QueueAi, type QueueItem, type QueueQuery, type QueueViewId, type ScreenPlace } from '@prdash/shared';

/** The places of the queue: `#tab=queue&view=stale&q=billing&source=ado&risk=high&who=agent&sel=<pr key>`. */
export interface Params {
  view: QueueViewId;
  q: string;
  source: string;
  risk: string;
  who: string;
  sel: string;
}

const isView = (v: string): v is QueueViewId => (QUEUE_VIEW_IDS as readonly string[]).includes(v) || (v.startsWith('view.') && new RegExp(VIEW_ID_PATTERN).test(v));
/** The view the address means when it names none: Waiting on me, or every open PR when the user is searching (a match elsewhere would be missed). */
const defaultView = (q: string): QueueViewId => (q === '' ? 'mine' : 'all');

export function readParams(place: ScreenPlace): Params {
  const q = place.params['q'] ?? '';
  const v = place.params['view'] ?? '';
  return { view: isView(v) ? v : defaultView(q), q, source: place.params['source'] ?? '', risk: place.params['risk'] ?? '', who: place.params['who'] ?? '', sel: place.params['sel'] ?? '' };
}

export const hasFilters = (f: Params): boolean => f.q !== '' || f.source !== '' || f.risk !== '' || f.who !== '';

export function toQuery(f: Params): QueueQuery {
  return {
    view: f.view,
    ...(f.q.trim() === '' ? {} : { q: f.q.trim() }),
    ...(f.source === 'github' || f.source === 'ado' ? { source: f.source } : {}),
    ...(f.risk === 'high' || f.risk === 'medium' || f.risk === 'low' ? { risk: f.risk } : {}),
    ...(f.who === 'human' || f.who === 'agent' ? { author: f.who } : {}),
    limit: '500',
  };
}

/** The address for the params with `next` changed: empty values and the view the address would give anyway are left out. */
/** The address of a criterion in Settings, which the view header links to (F17 T018). */
export const criterionHref = (id: string): string => `#tab=settings&scope=global&stab=criteria&crit=${encodeURIComponent(id)}`;

export function toPlace(f: Params, next: Partial<Params>): ScreenPlace {
  const merged = { ...f, ...next };
  const params = Object.fromEntries(Object.entries(merged).filter(([k, v]) => v !== '' && !(k === 'view' && v === defaultView(merged.q))));
  return { tab: 'queue', params };
}

/** "5h", or "3d" from two days: how long something waited. */
export const hours = (h: number): string => (h >= 48 ? `${String(Math.round(h / 24))}d` : `${String(Math.round(h))}h`);

export const hoursAgo = (ms: number, now: number = Date.now()): string => {
  const h = Math.max(0, Math.floor((now - ms) / 3_600_000));
  return h < 1 ? 'less than an hour ago' : `${hours(h)} ago`;
};

/** "3 PRs", "1 PR", or "2 of 7 PRs" when filters hide some of the view's. */
/** The one line the queue says when drafts are left out (AC-F02-1.5): how many, and where to show them. */
export const hiddenDraftsLine = (n: number): string => `${count(n, 'draft PR')} hidden. Turn on Show draft PRs in Settings to list ${n === 1 ? 'it' : 'them'}.`;

export const countLabel = (shown: number, inView: number): string => (shown === inView ? count(shown, 'PR') : `${String(shown)} of ${String(inView)} PRs`);

/** A signed number for a factor: "+12", "−4" (a real minus), "0". */
/** Changed lines of a PR; `undefined` when the platform gives no counts (Azure DevOps), which is not 0. */
export const changedLines = (item: Pick<QueueItem, 'size'>): number | undefined => (item.size.added === 'unknown' || item.size.deleted === 'unknown' ? undefined : item.size.added + item.size.deleted);

/** The size in words: "+63 −6 in 2 files", or "size not known, 2 files" when the platform gives no line counts. */
export const sizeText = (item: Pick<QueueItem, 'size'>): string =>
  item.size.added === 'unknown' || item.size.deleted === 'unknown'
    ? `size not known, ${count(item.size.files, 'file')}`
    : `+${item.size.added.toLocaleString('en-US')} −${item.size.deleted.toLocaleString('en-US')} in ${count(item.size.files, 'file')}`;

export const plusMinus = (n: number): string => (n > 0 ? `+${String(n)}` : n < 0 ? `−${String(Math.abs(n))}` : '0');

export function authorLabel(a: QueueItem['author']): { name: string; note: string } {
  if (a.kind === 'human') return { name: a.name, note: 'human' };
  if (a.kind === 'bot') return { name: a.name, note: 'bot' };
  if (a.kind === 'unknown') return { name: a.name, note: 'author type not known' };
  return { name: a.agent, note: a.directedBy === undefined ? (a.ownerUnknown === true ? 'agent, owner not known yet' : 'agent, no owner') : `agent, directed by ${a.directedBy}` };
}

/** The AI state in a few words for a row: findings, none, not run, or skipped. Never "clean". */
export function aiLine(ai: QueueAi): string {
  if (ai.state === 'findings') {
    const parts = [ai.high > 0 ? `${String(ai.high)} high` : '', ai.medium > 0 ? `${String(ai.medium)} medium` : '', ai.low > 0 ? `${String(ai.low)} low` : ''].filter(Boolean);
    return `AI: ${parts.length === 0 ? 'findings' : parts.join(', ')}`;
  }
  if (ai.state === 'none') return 'AI: no findings';
  if (ai.state === 'not-run') return 'AI: not run';
  return 'AI: skipped';
}

/** The AI state as a sentence for the details. "No findings" is not approval and not a sign the PR is safe (principle II). */
export function aiSentence(ai: QueueAi): string {
  if (ai.state === 'findings') {
    const total = ai.high + ai.medium + ai.low;
    return `The AI review raised ${String(ai.high)} high, ${String(ai.medium)} medium and ${String(ai.low)} low ${total === 1 ? 'finding' : 'findings'}${ai.raised ? ' and raised this PR for you' : ''}. AI is advisory: it can raise priority, never lower the risk tier, and a person reads the change.`;
  }
  if (ai.state === 'none') return 'The AI review found nothing. That is not approval and not a sign the PR is safe: a person reads the change.';
  if (ai.state === 'not-run') return 'No AI review has run on this PR.';
  return `AI review skipped: ${ai.reason}.`;
}

export const platformName = (source: QueueItem['source']): string => PLATFORM_LABEL[source === 'github' ? 'github' : 'ado'];

export interface ReadinessLine {
  label: string;
  ok: boolean;
  text: string;
}

export interface DetailModel {
  factors: { label: string; points: string }[];
  total: number;
  readiness: ReadinessLine[];
  wait: string;
  late: boolean;
  sizeLine: string;
  overBudget: boolean;
}

/** What the details column shows, derived from the row: the factors with their points and the total, the readiness lines, the wait against p75 and the size. */
export function detailModel(item: QueueItem): DetailModel {
  const owner = item.author.kind === 'agent' ? item.author.directedBy : item.author.name;
  const late = item.waitHours > item.p75Hours;
  const lines = changedLines(item);
  return {
    factors: item.factors.map((f) => ({ label: f.label, points: plusMinus(f.points) })),
    total: item.factors.reduce((sum, f) => sum + f.points, 0),
    readiness: [
      { label: 'Required checks', ok: item.checks === 'pass' || item.checks === 'none', text: item.checks === 'pass' ? 'all passed' : item.checks === 'fail' ? 'one or more failed' : item.checks === 'none' ? 'none required' : item.checks === 'unknown' ? 'not known: the rules for this branch cannot be read' : 'still running' },
      { label: 'Approvals', ok: typeof item.approvals.need === 'number' && item.approvals.have >= item.approvals.need, text: item.approvals.need === 'unknown' ? `${String(item.approvals.have)}, how many are needed is unknown` : `${String(item.approvals.have)} of ${String(item.approvals.need)}` },
      { label: 'Threads', ok: item.openThreads === 0, text: item.openThreads === 0 ? 'none open' : `${String(item.openThreads)} unresolved` },
      { label: 'Conflicts', ok: item.conflict === false, text: item.conflict === 'unknown' ? 'the platform has not said' : item.conflict ? 'conflicts with the target branch' : 'none' },
      (item.author.kind === 'agent' && item.author.ownerUnknown === true && owner === undefined) || item.author.kind === 'unknown'
        ? { label: 'Accountable human', ok: false, text: 'not known yet' }
        : { label: 'Accountable human', ok: owner !== undefined, text: owner ?? 'none: assign one, or the agent PR auto-closes' },
    ],
    wait: `Waiting ${hours(item.waitHours)}; ${item.team ?? 'the team'}'s p75 pickup time is ${hours(item.p75Hours)}${item.p75From === 'default' ? ' (the Global default: this team has no p75 yet)' : ''}.${late ? ` Past p75 by ${hours(item.waitHours - item.p75Hours)}.` : ''}`,
    late,
    sizeLine: sizeText(item),
    overBudget: lines !== undefined && lines > item.size.budget,
  };
}
