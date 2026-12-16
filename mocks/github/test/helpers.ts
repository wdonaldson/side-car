/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { memoryDestination } from '@prdash/core';
import { createMockGithub, type MockGithub, type MockGithubOptions } from '../src/index.js';

export const TOKEN = 'mock-token-priya';
export const AUTH = { authorization: `Bearer ${TOKEN}` };

export const defaultScenarioJson = (): unknown =>
  JSON.parse(readFileSync(new URL('../../scenarios/default.json', import.meta.url), 'utf8'));

export interface Started {
  mock: MockGithub;
  logs: ReturnType<typeof memoryDestination>;
  sleeps: number[];
  /** GET with the default valid token. */
  get(url: string, headers?: Record<string, string>): Promise<{ status: number; headers: Record<string, unknown>; json: <T = any>() => T; body: string }>;
}

export async function start(over: Partial<MockGithubOptions> = {}): Promise<Started> {
  const logs = memoryDestination();
  const sleeps: number[] = [];
  const mock = await createMockGithub({
    scenario: defaultScenarioJson(),
    logDestination: logs,
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    ...over,
  });
  return {
    mock,
    logs,
    sleeps,
    get: async (url, headers = {}) => {
      const res = await mock.app.inject({ method: 'GET', url, headers: { ...AUTH, ...headers } });
      return { status: res.statusCode, headers: res.headers, json: <T,>() => res.json() as T, body: res.body };
    },
  };
}
