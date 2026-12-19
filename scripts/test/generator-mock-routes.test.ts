import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ROUTE_FOLDERS, groupsIn, readFolder, renderIndex } from '../generators/mock-routes.js';

// F00 T096 (ADR-0025): each mocked platform serves its API from one routes file per area, listed by a generated index.

describe('the mock route index', () => {
  it('finds the route groups a file exports and ignores helpers', () => {
    const source = ['export const pullsRoutes: RouteGroup = (d) => {};', 'const hidden: RouteGroup = () => {};', 'export const PR_STATUSES = [];'].join('\n');
    expect(groupsIn(source)).toEqual(['pullsRoutes']);
  });

  it('lists the files in a stable order, whatever order they were found in', () => {
    const a = { file: 'b.routes.ts', names: ['bRoutes'] };
    const b = { file: 'a.routes.ts', names: ['a1Routes', 'a2Routes'] };
    expect(renderIndex([a, b])).toBe(renderIndex([b, a]));
    expect(renderIndex([a, b])).toContain('export const ROUTE_GROUPS: readonly RouteGroup[] = [a1Routes, a2Routes, bRoutes];');
  });

  it.each(ROUTE_FOLDERS)('%s lists exactly the routes files in it, and there is one per API area', (folder) => {
    const dir = fileURLToPath(new URL(`../../${folder}`, import.meta.url));
    const files = readFolder(dir);
    expect(files.length).toBeGreaterThanOrEqual(5);
    expect(readFileSync(`${dir}index.ts`, 'utf8')).toBe(renderIndex(files));
  });
});
