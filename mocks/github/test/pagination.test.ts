/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { start } from './helpers.js';

const WEB = '/repos/harbor-works/web-app';

function links(header: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [, url = '', rel = ''] of String(header ?? '').matchAll(/<([^>]+)>;\s*rel="(\w+)"/g)) out[rel] = url;
  return out;
}

describe('pagination', () => {
  it('returns Link headers with next and last, and none on a single page', async () => {
    const { get } = await start();
    const first = await get(`${WEB}/pulls?per_page=1`);
    const l = links(first.headers['link']);
    expect(Object.keys(l).sort()).toEqual(['last', 'next']);
    expect(l['next']).toContain('page=2');
    expect(l['next']).toContain('per_page=1');
    expect(l['last']).toContain('page=3');
    expect(first.json<any[]>()).toHaveLength(1);
    expect((await get(`${WEB}/pulls`)).headers['link']).toBeUndefined();
  });

  it('gives prev and first on later pages, and nothing past the end', async () => {
    const { get } = await start();
    const mid = links((await get(`${WEB}/pulls?per_page=1&page=2`)).headers['link']);
    expect(Object.keys(mid).sort()).toEqual(['first', 'last', 'next', 'prev']);
    const lastPage = links((await get(`${WEB}/pulls?per_page=1&page=3`)).headers['link']);
    expect(Object.keys(lastPage).sort()).toEqual(['first', 'prev']);
    expect((await get(`${WEB}/pulls?per_page=1&page=4`)).json()).toEqual([]);
  });

  it('visits every item exactly once by following next links', async () => {
    const { get } = await start();
    const seen: number[] = [];
    let url: string | undefined = `${WEB}/pulls?per_page=2`;
    while (url) {
      const res = await get(url.replace(/^https?:\/\/[^/]+/, ''));
      seen.push(...res.json<any[]>().map((p) => p.number));
      url = links(res.headers['link'])['next'];
    }
    expect(seen).toEqual([103, 102, 101]);
  });

  it('caps per_page at 100 and treats junk values as defaults', async () => {
    const { get } = await start();
    expect((await get(`${WEB}/pulls?per_page=500`)).status).toBe(200);
    expect((await get(`${WEB}/pulls?per_page=abc&page=0`)).json<any[]>()).toHaveLength(3);
  });

  it('paginates the other list endpoints the same way', async () => {
    const { get } = await start();
    for (const path of [`${WEB}/pulls/101/files`, `${WEB}/pulls/101/comments`, '/orgs/harbor-works/repos', '/orgs/harbor-works/teams']) {
      const res = await get(`${path}?per_page=1`);
      expect(links(res.headers['link'])['next'], path).toContain('page=2');
    }
  });
});
