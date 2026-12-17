/** Starts the mock from a scenario file (MOCK_SSH=1 adds git over SSH): `npm start -w @prdash/mock-github -- [scenario name or file] [port]`. */
import { scenarioFromArg } from '@prdash/mock-shared';
import { createMockGithub } from '../index.js';

const port = Number(process.argv[3] ?? process.env['MOCK_GITHUB_PORT'] ?? 4010);

const mock = await createMockGithub({ scenario: scenarioFromArg(process.argv[2]), git: true, ssh: process.env['MOCK_SSH'] === '1' });
await mock.listen(port);
// MOCK_SSH=1 also serves the repos over SSH (needs an sshd): the line says how a git client reaches them.
if (mock.ssh !== undefined) process.stderr.write(`ssh git: ${mock.ssh.url('/org/repo.git')}  GIT_SSH_COMMAND=${mock.ssh.sshCommand}\n`);
process.once('SIGINT', () => void mock.close().then(() => process.exit(0)));
process.once('SIGTERM', () => void mock.close().then(() => process.exit(0)));
