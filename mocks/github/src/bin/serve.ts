/** Starts the mock from a scenario file: `npm start -w @prdash/mock-github -- [scenario.json] [port]`. */
import { readFileSync } from 'node:fs';
import { createMockGithub } from '../index.js';

const scenarioPath = process.argv[2] ?? new URL('../../../scenarios/default.json', import.meta.url).pathname;
const port = Number(process.argv[3] ?? process.env['MOCK_GITHUB_PORT'] ?? 4010);

const mock = await createMockGithub({ scenario: JSON.parse(readFileSync(scenarioPath, 'utf8')) as unknown });
await mock.listen(port);
process.once('SIGINT', () => void mock.close().then(() => process.exit(0)));
process.once('SIGTERM', () => void mock.close().then(() => process.exit(0)));
