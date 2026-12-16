import { readFileSync } from 'node:fs';

/** The running version, from the package. The launcher shows it; the database records it in `meta.app_version`. */
export const APP_VERSION: string = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;
