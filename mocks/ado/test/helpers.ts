/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { memoryDestination } from '@prdash/core';
import { createMockAdo, type MockAdo, type MockAdoOptions } from '../src/index.js';

export const PAT = 'mock-ado-pat-tomas';
export const basic = (pat: string, user = ''): string => `Basic ${Buffer.from(`${user}:${pat}`).toString('base64')}`;
export const AUTH = { authorization: basic(PAT) };

/** Org-level and project-level API roots, as a client builds them. */
export const ORG = '/harborworks/_apis';
export const P = '/harborworks/Billing%20Platform/_apis';
export const REPO = `${P}/git/repositories/billing-api`;
export const JOBS = `${P}/git/repositories/jobs`;

export const defaultScenarioJson = (): any =>
  JSON.parse(readFileSync(new URL('../../scenarios/default.json', import.meta.url), 'utf8'));

export interface Res {
  status: number;
  headers: Record<string, unknown>;
  body: string;
  json<T = any>(): T;
}

export interface Started {
  mock: MockAdo;
  logs: ReturnType<typeof memoryDestination>;
  sleeps: number[];
  /** GET with the default PAT and api-version 7.1 (pass `version: null` to send none). */
  get(url: string, opts?: { headers?: Record<string, string>; version?: string | null }): Promise<Res>;
}

export async function start(over: Partial<MockAdoOptions> = {}): Promise<Started> {
  const logs = memoryDestination();
  const sleeps: number[] = [];
  const mock = await createMockAdo({
    scenario: defaultScenarioJson(),
    logDestination: logs,
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    ...over,
  });
  const wrap = (r: { statusCode: number; headers: Record<string, unknown>; body: string; json: () => unknown }): Res => ({
    status: r.statusCode, headers: r.headers, body: r.body, json: <T,>() => r.json() as T,
  });
  return {
    mock,
    logs,
    sleeps,
    get: async (url, { headers = {}, version = '7.1' } = {}) => {
      const withVersion = version === null || url.includes('api-version=') ? url : `${url}${url.includes('?') ? '&' : '?'}api-version=${version}`;
      return wrap(await mock.app.inject({ method: 'GET', url: withVersion, headers: { ...AUTH, ...headers } }));
    },
  };
}
