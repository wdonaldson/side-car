import type { FastifyReply, FastifyRequest } from 'fastify';

/** Azure DevOps pages two ways: `$top`/`$skip`, and an opaque continuation token in a header. */

export class BadRequest extends Error {}

const DEFAULT_TOP = 100;

const positive = (v: unknown): number | undefined => {
  const n = typeof v === 'string' ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 1 ? n : undefined;
};
const query = (req: FastifyRequest): Record<string, unknown> => req.query as Record<string, unknown>;

/** `$top` (default 100, lowered by the partial-pages fault) and `$skip`. */
export function topSkip<T>(req: FastifyRequest, items: readonly T[], cap?: number): T[] {
  const q = query(req);
  const asked = positive(q['$top']) ?? DEFAULT_TOP;
  const top = cap === undefined ? asked : Math.min(asked, cap);
  const skip = Number.isInteger(Number(q['$skip'])) && Number(q['$skip']) > 0 ? Number(q['$skip']) : 0;
  return items.slice(skip, skip + top);
}

/** Where `$top`/`$skip` paging of the changes endpoint continues, as the body reports it. */
export function topSkipWindow(req: FastifyRequest, cap?: number): { top: number; skip: number } {
  const q = query(req);
  const asked = positive(q['$top']) ?? DEFAULT_TOP;
  const skip = Number.isInteger(Number(q['$skip'])) && Number(q['$skip']) > 0 ? Number(q['$skip']) : 0;
  return { top: cap === undefined ? asked : Math.min(asked, cap), skip };
}

const encode = (offset: number): string => Buffer.from(`ct:${offset}`).toString('base64url');
function decode(token: string): number {
  const m = /^ct:(\d+)$/.exec(Buffer.from(token, 'base64url').toString('utf8'));
  if (!m?.[1]) throw new BadRequest(`The continuation token "${token}" is not valid.`);
  return Number(m[1]);
}

/** A page chosen by `$top` and `continuationToken`; sets `x-ms-continuationtoken` when more remains. */
export function continuation<T>(req: FastifyRequest, reply: FastifyReply, items: readonly T[], cap?: number): T[] {
  const q = query(req);
  const asked = positive(q['$top']) ?? DEFAULT_TOP;
  const top = cap === undefined ? asked : Math.min(asked, cap);
  const token = q['continuationToken'];
  const start = typeof token === 'string' && token !== '' ? decode(token) : 0;
  const end = start + top;
  if (end < items.length) reply.header('x-ms-continuationtoken', encode(end));
  return items.slice(start, end);
}
