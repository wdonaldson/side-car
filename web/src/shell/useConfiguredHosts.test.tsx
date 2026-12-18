// @vitest-environment jsdom
import './test-setup.js';
import { renderHook, waitFor } from '@testing-library/react';
import type { ApiClient } from '@prdash/shared';
import { describe, expect, it } from 'vitest';
import { useConfiguredHosts } from './app/useConfiguredHosts.js';

const apiWith = (sources: () => Promise<unknown>): ApiClient => ({ sources }) as unknown as ApiClient;
const source = (baseUrl: string) => ({ id: baseUrl, platform: 'github', edition: 'cloud', baseUrl, displayName: baseUrl, addedAt: 1, access: 'ok', nodes: [] });

describe('useConfiguredHosts (#839)', () => {
  it('is the distinct web hosts of the configured sources once they are read', async () => {
    const api = apiWith(() => Promise.resolve({ sources: [source('https://github.com'), source('https://dev.azure.com/contoso'), source('https://GitHub.com')] }));
    const { result } = renderHook(() => useConfiguredHosts(api, true, 'queue'));
    expect(result.current).toBeUndefined();
    await waitFor(() => expect(result.current).toEqual(['github.com', 'dev.azure.com']));
  });

  it('stays undefined with no source, when the read fails, when the api has no such call, and when switched off', async () => {
    const none = renderHook(() => useConfiguredHosts(apiWith(() => Promise.resolve({ sources: [] })), true, 'queue'));
    const failed = renderHook(() => useConfiguredHosts(apiWith(() => Promise.reject(new Error('offline'))), true, 'queue'));
    const missing = renderHook(() => useConfiguredHosts({} as ApiClient, true, 'queue'));
    const off = renderHook(() => useConfiguredHosts(apiWith(() => Promise.resolve({ sources: [source('https://github.com')] })), false, 'queue'));
    await new Promise((r) => setTimeout(r, 30));
    for (const r of [none, failed, missing, off]) expect(r.result.current).toBeUndefined();
  });
});
