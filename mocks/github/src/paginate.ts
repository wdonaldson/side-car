import type { FastifyReply, FastifyRequest } from 'fastify';

const DEFAULT_PER_PAGE = 30;
const MAX_PER_PAGE = 100;

const positiveInt = (v: unknown): number | undefined => {
  const n = typeof v === 'string' ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 1 ? n : undefined;
};

/**
 * One page of `items`, chosen by `page` and `per_page` (default 30, max 100), with GitHub's
 * `Link` header (next, last, first, prev). `cap` is the partial-pages fault: it lowers the page
 * size whatever the client asked for, so clients must follow `next`.
 */
export function paginate<T>(req: FastifyRequest, reply: FastifyReply, items: readonly T[], cap?: number): T[] {
  const q = req.query as Record<string, unknown>;
  const asked = Math.min(positiveInt(q['per_page']) ?? DEFAULT_PER_PAGE, MAX_PER_PAGE);
  const perPage = cap === undefined ? asked : Math.min(asked, cap);
  const page = positiveInt(q['page']) ?? 1;
  const last = Math.max(1, Math.ceil(items.length / perPage));

  const [pathname = '/', search = ''] = req.url.split('?');
  const link = (to: number, rel: string): string => {
    const params = new URLSearchParams(search);
    params.set('page', String(to));
    params.set('per_page', String(perPage));
    return `<http://${req.headers.host ?? 'localhost'}${pathname}?${params.toString()}>; rel="${rel}"`;
  };
  const links: string[] = [];
  if (page < last) links.push(link(page + 1, 'next'), link(last, 'last'));
  if (page > 1) links.push(link(1, 'first'), link(Math.min(page - 1, last), 'prev'));
  if (links.length > 0) reply.header('link', links.join(', '));

  return items.slice((page - 1) * perPage, page * perPage);
}
