import type { Static, TArray, TSchema } from '@sinclair/typebox';
import { ConnectorFailure } from '../../domain/errors.js';
import type { GithubClient } from './client.js';
import { parseResponse } from './schema.js';

export const PER_PAGE = 100;

export async function all<T extends TSchema>(client: GithubClient, path: string, schema: TArray<T>, what: string): Promise<Static<T>[]> {
  const out: Static<T>[] = [];
  for await (const page of client.pages(`${path}${path.includes('?') ? '&' : '?'}per_page=${PER_PAGE}`, { what })) out.push(...parseResponse(schema, what, page));
  return out;
}

/** What GitHub refuses a token without the right to see it is not a failure of the PR read: it is "no requirements known". */
export async function optional<T>(read: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await read();
  } catch (e) {
    if (e instanceof ConnectorFailure && (e.code === 'no-access' || e.code === 'not-found')) return fallback;
    throw e;
  }
}
