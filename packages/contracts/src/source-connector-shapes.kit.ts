// Shape checks for the source-connector contract kit (F01 T003). Each returns the problems it found, in the words a failing
// kit prints, and nothing when the shape is right. They check what a feature can rely on (enums, finite times, arrays), not
// what a platform happened to send. Imported only by the kit and its tests, never by the barrel.

import type { ConnectorErrorCode } from './source-connector.js';

const STATES = ['open', 'merged', 'closed'];
const ACCOUNT_KINDS = ['person', 'service', 'bot'];
const VOTES = ['approved', 'changes-requested', 'commented', 'waiting', 'rejected', 'none'];
const CHECK_STATES = ['pending', 'success', 'failure', 'neutral', 'skipped'];
const POLICY_KINDS = ['required-reviewers', 'min-reviewers', 'build', 'comments-resolved', 'work-item', 'other'];
const POLICY_STATES = ['satisfied', 'pending', 'failing', 'not-applicable'];
const REVIEWER_KINDS = ['account', 'team', 'group'];
const THREAD_KINDS = ['review', 'issue'];
const REVISION_KINDS = ['head-sha', 'iteration'];
const FILE_STATUSES = ['added', 'modified', 'removed', 'renamed', 'copied'];
const REASONS = ['review-requested', 'team-review-requested', 'author', 'mentioned', 'code-owner', 'involved'];
const ERROR_CODES: readonly ConnectorErrorCode[] = ['rate-limited', 'no-access', 'sso-required', 'unauthorized', 'not-found', 'unreachable', 'unsupported'];

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): boolean => typeof v === 'string' && v.trim() !== '';
const time = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const optTime = (v: unknown): boolean => v === undefined || time(v);

function account(v: unknown, at: string, out: string[]): void {
  if (!isRec(v) || !text(v['platformUserId']) || !text(v['login']) || !ACCOUNT_KINDS.includes(v['kind'] as string)) out.push(`${at} must be an account with a platformUserId, a login and a kind (${ACCOUNT_KINDS.join(', ')})`);
}

function list(d: Rec, key: string, out: string[], each: (item: Rec, at: string) => void): void {
  const items = d[key];
  if (!Array.isArray(items)) {
    out.push(`${key} must be an array`);
    return;
  }
  items.forEach((item, i) => {
    const at = `${key}[${i}]`;
    if (!isRec(item)) out.push(`${at} must be an object`);
    else each(item, at);
  });
}

const oneOf = (v: unknown, allowed: readonly string[], at: string, out: string[]): void => {
  if (!allowed.includes(v as string)) out.push(`${at} must be one of ${allowed.join(', ')}`);
};

export function pullRequestDetailProblems(d: unknown): string[] {
  if (!isRec(d)) return ['the detail is not an object'];
  const out: string[] = [];
  for (const k of ['prKey', 'platformId', 'repo', 'baseRef', 'headRef', 'headSha']) if (!text(d[k])) out.push(`${k} must be a non-empty string`);
  if (typeof d['title'] !== 'string' || typeof d['body'] !== 'string') out.push('title and body must be strings');
  if (!Number.isInteger(d['number']) || (d['number'] as number) < 1) out.push('number must be a positive integer');
  oneOf(d['state'], STATES, 'state', out);
  if (typeof d['draft'] !== 'boolean') out.push('draft must be a boolean');
  account(d['author'], 'author', out);
  for (const k of ['createdAt', 'updatedAt']) if (!time(d[k])) out.push(`${k} must be a finite time in milliseconds`);
  for (const k of ['closedAt', 'mergedAt']) if (!optTime(d[k])) out.push(`${k} must be a finite time in milliseconds when present`);
  if (!Array.isArray(d['labels']) || !(d['labels'] as unknown[]).every((l) => typeof l === 'string')) out.push('labels must be an array of strings');

  list(d, 'reviewers', out, (r, at) => {
    if (!text(r['reviewerRef']) || !text(r['login'])) out.push(`${at} needs a reviewerRef and a login`);
    oneOf(r['kind'], REVIEWER_KINDS, `${at}.kind`, out);
    if (typeof r['required'] !== 'boolean') out.push(`${at}.required must be a boolean`);
    if (!optTime(r['requestedAt'])) out.push(`${at}.requestedAt must be a finite time when present`);
  });
  list(d, 'threads', out, (t, at) => {
    if (!text(t['platformId'])) out.push(`${at}.platformId must be a non-empty string`);
    oneOf(t['kind'], THREAD_KINDS, `${at}.kind`, out);
    if (typeof t['resolved'] !== 'boolean' || typeof t['outdated'] !== 'boolean') out.push(`${at}.resolved and ${at}.outdated must be booleans`);
    if (!Array.isArray(t['comments'])) out.push(`${at}.comments must be an array`);
    else
      (t['comments'] as unknown[]).forEach((c, j) => {
        if (!isRec(c) || !text(c['platformId']) || typeof c['body'] !== 'string' || !time(c['createdAt'])) out.push(`${at}.comments[${j}] needs a platformId, a body and a createdAt`);
        else account(c['author'], `${at}.comments[${j}].author`, out);
      });
  });
  list(d, 'votes', out, (v, at) => {
    if (!text(v['reviewerRef']) || !text(v['platformValue'])) out.push(`${at} needs a reviewerRef and a platformValue`);
    oneOf(v['value'], VOTES, `${at}.value`, out);
    if (!time(v['votedAt'])) out.push(`${at}.votedAt must be a finite time`);
    if (typeof v['stale'] !== 'boolean') out.push(`${at}.stale must be a boolean`);
  });
  list(d, 'checks', out, (c, at) => {
    if (!text(c['name']) || !text(c['revisionId'])) out.push(`${at} needs a name and a revisionId`);
    oneOf(c['state'], CHECK_STATES, `${at}.state`, out);
    if (typeof c['required'] !== 'boolean') out.push(`${at}.required must be a boolean`);
  });
  list(d, 'policies', out, (p, at) => {
    if (!text(p['name'])) out.push(`${at}.name must be a non-empty string`);
    oneOf(p['kind'], POLICY_KINDS, `${at}.kind`, out);
    oneOf(p['state'], POLICY_STATES, `${at}.state`, out);
    if (typeof p['blocking'] !== 'boolean') out.push(`${at}.blocking must be a boolean`);
  });
  list(d, 'revisions', out, (r, at) => {
    if (!text(r['revisionId']) || !text(r['sha'])) out.push(`${at} needs a revisionId and a sha`);
    oneOf(r['kind'], REVISION_KINDS, `${at}.kind`, out);
    if (!time(r['pushedAt'])) out.push(`${at}.pushedAt must be a finite time`);
    if (typeof r['forcePush'] !== 'boolean') out.push(`${at}.forcePush must be a boolean`);
  });
  list(d, 'files', out, (f, at) => {
    if (!text(f['path']) || !text(f['revisionId'])) out.push(`${at} needs a path and a revisionId`);
    oneOf(f['status'], FILE_STATUSES, `${at}.status`, out);
    // Line counts are optional (absent means unknown); when given they are integers.
    for (const k of ['additions', 'deletions']) if (f[k] !== undefined && !Number.isInteger(f[k])) out.push(`${at}.${k} must be an integer when given`);
  });
  list(d, 'workItems', out, (w, at) => {
    if (!text(w['ref']) || typeof w['title'] !== 'string' || typeof w['state'] !== 'string') out.push(`${at} needs a ref, a title and a state`);
    if (!Array.isArray(w['tags'])) out.push(`${at}.tags must be an array`);
  });
  return out;
}

export function involvementHitProblems(h: unknown): string[] {
  if (!isRec(h)) return ['the hit is not an object'];
  const out: string[] = [];
  if (!text(h['prKey'])) out.push('prKey must be a non-empty string');
  if (!time(h['updatedAt'])) out.push('updatedAt must be a finite time');
  const reasons = h['reasons'];
  if (!Array.isArray(reasons) || reasons.length === 0) out.push('reasons must be a non-empty array');
  else reasons.forEach((r, i) => oneOf(r, REASONS, `reasons[${i}]`, out));
  return out;
}

/** An error a connector throws: an `Error` with a known `code` (and `retryAt` for a rate limit), and no credential in its message. */
export function connectorErrorProblems(e: unknown, secret?: string): string[] {
  if (!(e instanceof Error)) return ['a connector must throw an Error'];
  const out: string[] = [];
  const code = (e as { code?: unknown }).code;
  if (!ERROR_CODES.includes(code as ConnectorErrorCode)) out.push(`code must be one of ${ERROR_CODES.join(', ')}`);
  if (code === 'rate-limited' && !time((e as { retryAt?: unknown }).retryAt)) out.push('a rate-limited error must carry retryAt, the time the source may try again');
  if (secret !== undefined && (e.message.includes(secret) || String(e.stack ?? '').includes(secret))) out.push('the error leaks the credential');
  return out;
}
