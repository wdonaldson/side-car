/** Starts the mock from a scenario file: `npm start -w @prdash/mock-ado -- [scenario name or file] [port] [services|server]`. */
import { scenarioFromArg } from '@prdash/mock-shared';
import { createMockAdo, type Flavor } from '../index.js';

const port = Number(process.argv[3] ?? process.env['MOCK_ADO_PORT'] ?? 4020);
const flavor: Flavor = process.argv[4] === 'server' ? 'server' : 'services';

const mock = await createMockAdo({ scenario: scenarioFromArg(process.argv[2]), flavor, git: true });
await mock.listen(port);
process.once('SIGINT', () => void mock.close().then(() => process.exit(0)));
process.once('SIGTERM', () => void mock.close().then(() => process.exit(0)));
