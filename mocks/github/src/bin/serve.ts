/** Starts the mock from a scenario file: `npm start -w @prdash/mock-github -- [scenario name or file] [port]`. */
import { scenarioFromArg } from '@prdash/mock-shared';
import { createMockGithub } from '../index.js';

const port = Number(process.argv[3] ?? process.env['MOCK_GITHUB_PORT'] ?? 4010);

const mock = await createMockGithub({ scenario: scenarioFromArg(process.argv[2]), git: true });
await mock.listen(port);
process.once('SIGINT', () => void mock.close().then(() => process.exit(0)));
process.once('SIGTERM', () => void mock.close().then(() => process.exit(0)));
