import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

// A script-level test: `npm run dev:mock` runs server/src/bin/dev-mock.ts, which starts the GitHub mock, the
// Azure DevOps mock and the app in one process. Nothing here touches a real platform or a real model.

const root = fileURLToPath(new URL('../../', import.meta.url));
const TOKEN = 'dev-mock-test-token';
const children: ChildProcess[] = [];

afterEach(() => {
  for (const c of children.splice(0)) if (c.exitCode === null) c.kill('SIGKILL');
});

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });

async function until<T>(what: string, fn: () => Promise<T | undefined>, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    try {
      const v = await fn();
      if (v !== undefined) return v;
    } catch {
      // not up yet
    }
    if (Date.now() > end) throw new Error(`${what} did not come up within ${ms} ms`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

const exited = (c: ChildProcess): Promise<number | null> =>
  c.exitCode !== null ? Promise.resolve(c.exitCode) : new Promise((resolve) => c.once('exit', (code) => resolve(code)));

describe('npm run dev:mock', () => {
  it('starts both mocks and the app, prints the URLs and fake tokens, passes the mock URLs on, and stops cleanly', async () => {
    const [github, ado, app] = [await freePort(), await freePort(), await freePort()];
    const child = spawn(process.execPath, ['--import', 'tsx', 'server/src/bin/dev-mock.ts'], {
      cwd: root,
      env: {
        PATH: process.env['PATH'] ?? '',
        MOCK_GITHUB_PORT: String(github),
        MOCK_ADO_PORT: String(ado),
        PRDASH_PORT: String(app),
        PRDASH_TOKEN: TOKEN,
        PRDASH_NO_OPEN: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    children.push(child);
    let out = '';
    child.stdout?.on('data', (d: Buffer) => { out += d.toString(); });
    child.stderr?.on('data', (d: Buffer) => { out += d.toString(); });

    const json = async (url: string): Promise<unknown> => {
      const res = await fetch(url);
      return res.status === 200 ? ((await res.json()) as unknown) : undefined;
    };
    expect(await until('the GitHub mock', () => json(`http://127.0.0.1:${github}/__mock/health`))).toMatchObject({ ok: true, mock: 'github' });
    expect(await until('the Azure DevOps mock', () => json(`http://127.0.0.1:${ado}/__mock/health`))).toMatchObject({ ok: true, mock: 'ado' });
    expect(await until('the app', () => json(`http://127.0.0.1:${app}/api/health?token=${TOKEN}`))).toEqual({ ok: true });

    // The banner: where everything is, and the fake credentials to point a client at.
    await until('the banner', () => Promise.resolve(out.includes('mock-token-priya') ? true : undefined));
    expect(out).toContain(`http://127.0.0.1:${github}`);
    expect(out).toContain(`http://127.0.0.1:${ado}`);
    expect(out).toContain(`http://127.0.0.1:${app}/?token=${TOKEN}`);
    expect(out).toContain('mock-ado-pat-tomas');

    // The app logs the mock URLs it was given, through the logger (it does not read them yet).
    const line = out.split('\n').find((l) => l.includes('mock.urls'));
    expect(line, 'a mock.urls log line').toBeDefined();
    expect(JSON.parse(line ?? '{}')).toMatchObject({
      ns: 'prdash:service:dev',
      evt: 'mock.urls',
      data: { github: `http://127.0.0.1:${github}`, ado: `http://127.0.0.1:${ado}`, engines: ['mock'] },
    });

    child.kill('SIGTERM');
    // Windows has no SIGTERM: the process is ended outright (no exit code), as ADR-0020 says of signals there.
    expect(await Promise.race([exited(child), new Promise<'hung'>((r) => setTimeout(() => r('hung'), 10_000))])).toBe(process.platform === 'win32' ? null : 0);
    await expect(fetch(`http://127.0.0.1:${github}/__mock/health`)).rejects.toThrow();
    await expect(fetch(`http://127.0.0.1:${app}/api/health?token=${TOKEN}`)).rejects.toThrow();
  }, 60_000);
});
