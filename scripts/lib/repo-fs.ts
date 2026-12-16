import { existsSync, readdirSync } from 'node:fs';
import type { RepoFs } from './projects.js';

/** A RepoFs over a directory on disk. */
export const diskFs = (root: string): RepoFs => ({
  exists: (path) => existsSync(`${root}/${path}`),
  listDirs: (path) => {
    try {
      return readdirSync(`${root}/${path}`, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .sort();
    } catch {
      return [];
    }
  },
});
