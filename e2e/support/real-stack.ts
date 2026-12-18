// The real service, worker and web shell over one mock scenario, started for a spec that writes (the shared service of the run is read
// only by convention). One process per test; `stop` ends it. Everything it serves is fictional.
import { type ChildProcess, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../../', import.meta.url));

export interface RealStack {
  /** The address the page opens, token included. */
  url: string;
  stop: () => Promise<void>;
}

export async function startRealStack(scenario: string, token: string): Promise<RealStack> {
  const child: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'server/test/support/real-stack.ts'], {
    cwd: repo,
    env: { ...process.env, PRDASH_TOKEN: token, PRDASH_REAL_STACK_SCENARIO: scenario, FORCE_COLOR: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const url = await new Promise<string>((resolve, reject) => {
    let out = '';
    child.stdout?.on('data', (d: Buffer) => {
      out += d.toString();
      const line = out.split('\n').find((l) => l.startsWith('{'));
      if (line !== undefined) resolve((JSON.parse(line) as { url: string }).url);
    });
    child.once('exit', (code) => reject(new Error(`the real stack stopped (${String(code)}) before it was ready`)));
    setTimeout(() => reject(new Error('the real stack did not start in 60 s')), 60_000).unref();
  });
  return {
    url,
    stop: async () => {
      if (child.exitCode !== null) return;
      await new Promise<void>((resolve) => {
        child.once('exit', () => resolve());
        child.kill('SIGTERM');
        setTimeout(() => child.kill('SIGKILL'), 10_000).unref();
      });
    },
  };
}
