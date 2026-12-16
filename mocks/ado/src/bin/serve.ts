/** Starts the mock from a scenario file: `npm start -w @prdash/mock-ado -- [scenario.json] [port] [services|server]`. */
import { readFileSync } from 'node:fs';
import { createMockAdo, type Flavor } from '../index.js';

const scenarioPath = process.argv[2] ?? new URL('../../../scenarios/default.json', import.meta.url).pathname;
const port = Number(process.argv[3] ?? process.env['MOCK_ADO_PORT'] ?? 4020);
const flavor: Flavor = process.argv[4] === 'server' ? 'server' : 'services';

const mock = await createMockAdo({ scenario: JSON.parse(readFileSync(scenarioPath, 'utf8')) as unknown, flavor });
await mock.listen(port);
process.once('SIGINT', () => void mock.close().then(() => process.exit(0)));
process.once('SIGTERM', () => void mock.close().then(() => process.exit(0)));
