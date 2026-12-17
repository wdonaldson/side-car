/** Starts the mock from a scenario file (MOCK_SSH=1 adds git over SSH): `npm start -w @prdash/mock-ado -- [scenario name or file] [port] [services|server]`. */
import { scenarioFromArg } from '@prdash/mock-shared';
import { createMockAdo, type Flavor } from '../index.js';

const port = Number(process.argv[3] ?? process.env['MOCK_ADO_PORT'] ?? 4020);
const flavor: Flavor = process.argv[4] === 'server' ? 'server' : 'services';

const mock = await createMockAdo({ scenario: scenarioFromArg(process.argv[2]), flavor, git: true, ssh: process.env['MOCK_SSH'] === '1' });
await mock.listen(port);
// MOCK_SSH=1 also serves the repos over SSH (needs an sshd): the line says how a git client reaches them.
if (mock.ssh !== undefined) process.stderr.write(`ssh git: ${mock.ssh.url('v3/org/project/repo')}  GIT_SSH_COMMAND=${mock.ssh.sshCommand}\n`);
process.once('SIGINT', () => void mock.close().then(() => process.exit(0)));
process.once('SIGTERM', () => void mock.close().then(() => process.exit(0)));
