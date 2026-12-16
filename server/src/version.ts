import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The running version (ADR-0020): from the nearest package.json above this file that names this app. From a checkout that
 * is `server/package.json`; in a release, where the server is bundled beside the package, it is the package's own. The
 * launcher shows it, the service publishes it, and the database records it in `meta.app_version`.
 */
const APP_PACKAGES = new Set(['@prdash/server', 'prdash']);

function readVersion(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    const file = join(dir, 'package.json');
    if (existsSync(file)) {
      const pkg = JSON.parse(readFileSync(file, 'utf8')) as { name?: string; version?: string };
      if (pkg.name !== undefined && APP_PACKAGES.has(pkg.name) && pkg.version !== undefined) return pkg.version;
    }
    const up = dirname(dir);
    if (up === dir) throw new Error('Could not find the package.json that holds the app version.');
    dir = up;
  }
}

export const APP_VERSION: string = readVersion();

/** The licence of the project (SPDX id), shown on About. Keep in step with LICENSE. */
export const LICENCE = 'MIT';
