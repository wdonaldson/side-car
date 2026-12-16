/**
 * `npm run dev:mock`: the GitHub mock, the Azure DevOps mock and the app, in one process, all on loopback.
 * The app gets the mock base URLs in PRDASH_MOCK_GITHUB_URL and PRDASH_MOCK_ADO_URL (it only logs them for now)
 * and the mock engine in PRDASH_ENGINE=mock. Nothing here reaches a real platform or a real model (ADR-0022).
 * Ports: MOCK_GITHUB_PORT (4010), MOCK_ADO_PORT (4020), PRDASH_PORT. Scenario: PRDASH_MOCK_SCENARIO, a name from
 * mocks/scenarios (`empty-org`, `large-queue`, `rate-limited`, `offline`, `token-expired`) or a file path.
 * Both mocks serve their repos over git (clone with the fake token as the password), log every write at
 * /__mock/writes, and switch scenario or fault at runtime through /__mock/scenario and /__mock/faults.
 */
import { LOOPBACK_HOST } from '@prdash/shared';
import { createMockAdo } from '@prdash/mock-ado';
import { createMockGithub } from '@prdash/mock-github';
import { readScenarioFile } from '@prdash/mock-engine';

interface Scenario {
  name: string;
  tokens: { value: string; login: string }[];
  ado?: { org: string; tokens: { value: string; identity: string }[] };
}

const scenarioJson = readScenarioFile();
const scenario = scenarioJson as Scenario;

const github = await createMockGithub({ scenario: scenarioJson, git: true });
const ado = await createMockAdo({ scenario: scenarioJson, git: true });
const githubUrl = await github.listen({ host: LOOPBACK_HOST, port: Number(process.env['MOCK_GITHUB_PORT'] ?? 4010) });
const adoUrl = await ado.listen({ host: LOOPBACK_HOST, port: Number(process.env['MOCK_ADO_PORT'] ?? 4020) });

process.env['PRDASH_MOCK_GITHUB_URL'] = githubUrl;
process.env['PRDASH_MOCK_ADO_URL'] = adoUrl;
process.env['PRDASH_ENGINE'] = 'mock';

const out = (line = ''): void => void process.stdout.write(`${line}\n`);
out(`Mock platforms (scenario "${scenario.name}"). The tokens below are fake; real ones are never accepted.`);
out(`  GitHub        ${githubUrl}`);
for (const t of scenario.tokens) out(`    token ${t.value}  (${t.login})`);
out(`    git clone     ${githubUrl}/<org>/<repo>.git   (user: any, password: the token)`);
out(`    control       ${githubUrl}/__mock/scenario  /__mock/faults  /__mock/writes`);
out(`  Azure DevOps  ${adoUrl}/${scenario.ado?.org ?? ''}`);
for (const t of scenario.ado?.tokens ?? []) out(`    PAT ${t.value}  (${t.identity})`);
out(`    git clone     ${adoUrl}/${scenario.ado?.org ?? ''}/<project>/_git/<repo>   (user: empty, password: the PAT)`);
out(`    control       ${adoUrl}/__mock/scenario  /__mock/faults  /__mock/writes`);
out('  Review engine mock (scripted findings, no model calls)');
out();

let stopping = false;
const stop = (): void => {
  if (stopping) return;
  stopping = true;
  void Promise.all([github.close(), ado.close()]).then(
    () => process.exit(0),
    () => process.exit(1),
  );
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);

// The app starts last, so it sees the environment above. It prints its own URL and opens the browser.
await import('./dev.js');
