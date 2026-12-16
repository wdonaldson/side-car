import { readFileSync } from 'node:fs';

/** The running version, from the package. The launcher shows it; the database records it in `meta.app_version`. */
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
export const APP_VERSION: string = pkg.version;

/** The licence of the project (SPDX id), shown on About. Keep in step with LICENSE. */
export const LICENCE = 'MIT';
