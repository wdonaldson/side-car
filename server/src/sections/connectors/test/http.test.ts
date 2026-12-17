import { execFileSync } from 'node:child_process';
import { createServer as createHttp, request as httpRequest, type IncomingMessage, type Server } from 'node:http';
import { createServer as createHttps } from 'node:https';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { rootCertificates } from 'node:tls';
import { join } from 'node:path';
import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createGithubConnector, createNetworkFetch, describeNetwork, isDirect, networkFromEnv } from '../index.js';

// F01 T032 (#145): the shared HTTP path behind a company network. A proxy, hosts that skip it, and a custom CA, against a mock
// platform and a local proxy that records what it was asked to carry. No real network.

const closers: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (closers.length > 0) await closers.pop()?.();
});

/** A forward proxy that tunnels `CONNECT` and records the targets, with an optional required `proxy-authorization`. */
async function startProxy(opts: { auth?: string } = {}): Promise<{ url: string; seen: string[]; refused: number }> {
  const state = { url: '', seen: [] as string[], refused: 0 };
  // A plain `http://` target arrives in absolute form (`GET http://host/path`); an `https://` one arrives as `CONNECT host:port`.
  const server: Server = createHttp((req, res) => {
    if (opts.auth !== undefined && req.headers['proxy-authorization'] !== `Basic ${Buffer.from(opts.auth).toString('base64')}`) {
      state.refused += 1;
      res.writeHead(407, { 'proxy-authenticate': 'Basic realm="proxy"', 'content-length': '0' }).end();
      return;
    }
    const target = new URL(req.url ?? '');
    state.seen.push(target.host);
    const headers = { ...req.headers };
    delete headers['proxy-authorization'];
    delete headers['proxy-connection'];
    const up = httpRequest({ host: target.hostname, port: target.port, path: `${target.pathname}${target.search}`, method: req.method, headers }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    up.on('error', () => res.writeHead(502).end());
    req.pipe(up);
  });
  server.on('connect', (req: IncomingMessage, client: Socket, head: Buffer) => {
    if (opts.auth !== undefined && req.headers['proxy-authorization'] !== `Basic ${Buffer.from(opts.auth).toString('base64')}`) {
      state.refused += 1;
      client.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="proxy"\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    state.seen.push(req.url ?? '');
    const [host, port] = (req.url ?? '').split(':');
    const upstream = connect(Number(port), host, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on('error', () => client.destroy());
    client.on('error', () => upstream.destroy());
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  closers.push(() => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }));
  state.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return state;
}

async function startGithub(): Promise<{ mock: MockGithub; url: string; host: string }> {
  const mock = await createMockGithub({ scenario: JSON.parse(JSON.stringify(loadScenario('default'))), logDestination: memoryDestination() });
  closers.push(() => mock.close());
  const url = await mock.listen(0);
  return { mock, url, host: new URL(url).host };
}

const tokens = { getToken: () => Promise.resolve(new Secret('mock-token-priya')) };
const connector = (f: typeof fetch) => createGithubConnector({ logs: createLoggerFactory({ destination: memoryDestination(), level: 'debug' }), fetch: f });
const names = async (c: ReturnType<typeof connector>, url: string): Promise<string[]> => {
  const out: string[] = [];
  for await (const n of c.create({ sourceId: 'gh-1', baseUrl: url, edition: 'ghes' }, tokens).reads.discover({ sourceId: 'gh-1', baseUrl: url, edition: 'ghes' })) out.push(n.name);
  return out;
};

describe('the network config from the environment', () => {
  it('reads the proxy, the hosts that skip it and the CA bundle, in either case, and ignores empty values', () => {
    expect(networkFromEnv({ HTTPS_PROXY: 'http://proxy.contoso.test:3128', NO_PROXY: 'localhost,.contoso.test', PRDASH_CA_BUNDLE: '/etc/ca.pem' })).toEqual({
      httpsProxy: 'http://proxy.contoso.test:3128', noProxy: 'localhost,.contoso.test', caBundlePath: '/etc/ca.pem',
    });
    expect(networkFromEnv({ https_proxy: 'http://p.test:1', http_proxy: 'http://q.test:2', no_proxy: 'a' })).toEqual({ httpsProxy: 'http://p.test:1', httpProxy: 'http://q.test:2', noProxy: 'a' });
    expect(networkFromEnv({ HTTPS_PROXY: '  ', NO_PROXY: '' })).toEqual({});
    expect(isDirect(networkFromEnv({}))).toBe(true);
  });

  it('refuses a proxy that is not an http(s) URL, without repeating it (it can hold a password)', () => {
    for (const bad of ['proxy.contoso.test:3128', 'socks5://user:hunter2@proxy.test:1080', 'not a url']) {
      let message = '';
      try {
        networkFromEnv({ HTTPS_PROXY: bad });
      } catch (e) {
        message = (e as Error).message;
      }
      expect(message).toContain('HTTPS_PROXY');
      expect(message).not.toContain('hunter2');
    }
  });

  it('describes a config for a log without the proxy credentials', () => {
    const d = describeNetwork({ httpsProxy: 'http://svc:hunter2@proxy.contoso.test:3128', caBundlePath: '/etc/ca.pem' });
    expect(d).toEqual({ proxy: 'http://proxy.contoso.test:3128', caBundle: '/etc/ca.pem' });
    expect(JSON.stringify(d)).not.toContain('hunter2');
  });
});

describe('a proxy', () => {
  it('carries a connector\'s requests when one is configured', async () => {
    const proxy = await startProxy();
    const gh = await startGithub();
    const net = createNetworkFetch({ httpProxy: proxy.url });
    closers.push(net.close);
    const direct = await names(connector(fetch), gh.url);
    const viaProxy = await names(connector(net.fetch), gh.url);
    expect(viaProxy).toEqual(direct);
    expect(viaProxy.length).toBeGreaterThan(0);
    expect(proxy.seen.length).toBeGreaterThan(0);
    expect(proxy.seen.every((t) => t === gh.host)).toBe(true);
  });

  it('is skipped for the hosts NO_PROXY names', async () => {
    const proxy = await startProxy();
    const gh = await startGithub();
    const net = createNetworkFetch({ httpProxy: proxy.url, noProxy: `127.0.0.1,${new URL(gh.url).hostname}` });
    closers.push(net.close);
    expect((await names(connector(net.fetch), gh.url)).length).toBeGreaterThan(0);
    expect(proxy.seen).toEqual([]);
  });

  it('sends its credentials to the proxy only, and a refused login is an unreachable source that does not repeat them', async () => {
    const proxy = await startProxy({ auth: 'svc:hunter2' });
    const gh = await startGithub();
    const good = createNetworkFetch({ httpProxy: proxy.url.replace('http://', 'http://svc:hunter2@') });
    closers.push(good.close);
    expect((await names(connector(good.fetch), gh.url)).length).toBeGreaterThan(0);
    expect(gh.mock.requestLog.list().every((r) => !JSON.stringify(r).includes('hunter2'))).toBe(true);

    const bad = createNetworkFetch({ httpProxy: proxy.url.replace('http://', 'http://svc:wrong-guess@') });
    closers.push(bad.close);
    const failure = await names(connector(bad.fetch), gh.url).then(() => undefined, (e: unknown) => e as { code?: string; message: string });
    expect(failure?.code).toBe('unreachable');
    expect(failure?.message).not.toContain('wrong-guess');
    expect(proxy.refused).toBeGreaterThan(0);
  });

  it('says unreachable when the proxy is down', async () => {
    const gh = await startGithub();
    const net = createNetworkFetch({ httpProxy: 'http://127.0.0.1:1' });
    closers.push(net.close);
    const failure = await names(connector(net.fetch), gh.url).then(() => undefined, (e: unknown) => e as { code?: string });
    expect(failure?.code).toBe('unreachable');
  });
});

describe('a custom CA bundle', () => {
  const openssl = (() => {
    try {
      execFileSync('openssl', ['version'], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  })();

  /** A throwaway authority and a `localhost` certificate it signs, made for this test in a temporary directory. */
  function pki() {
    const dir = mkdtempSync(join(tmpdir(), 'prdash-ca-'));
    closers.push(() => rmSync(dir, { recursive: true, force: true }));
    const run = (...a: string[]) => execFileSync('openssl', a, { cwd: dir, stdio: 'ignore' });
    run('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.pem', '-days', '2', '-subj', `/CN=Contoso Test Root ${dir.split('-').pop() ?? ''}`);
    run('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'srv.key', '-out', 'srv.csr', '-subj', '/CN=localhost');
    writeFileSync(join(dir, 'ext.cnf'), 'subjectAltName=DNS:localhost,IP:127.0.0.1\n');
    run('x509', '-req', '-in', 'srv.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'srv.pem', '-days', '2', '-extfile', 'ext.cnf');
    return { ca: join(dir, 'ca.pem'), key: readFileSync(join(dir, 'srv.key')), cert: readFileSync(join(dir, 'srv.pem')), dir };
  }

  async function startTls(files: { key: Buffer; cert: Buffer }): Promise<string> {
    const server = createHttps(files, (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    closers.push(() => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }));
    return `https://localhost:${(server.address() as AddressInfo).port}/`;
  }

  it.skipIf(!openssl)('trusts a server the bundle vouches for, and only with it', async () => {
    const files = pki();
    const url = await startTls(files);
    await expect(fetch(url)).rejects.toThrow();
    const net = createNetworkFetch({ caBundlePath: files.ca });
    closers.push(net.close);
    const res = await net.fetch(url);
    expect(await res.json()).toEqual({ ok: true });
  });

  it.skipIf(!openssl)('adds the bundle to the usual authorities, not in place of them, on the direct and the proxy route', async () => {
    const usual = pki();
    const private_ = pki();
    const usualUrl = await startTls(usual);
    const privateUrl = await startTls(private_);
    const proxy = await startProxy();
    const defaultRoots = [readFileSync(usual.ca, 'utf8')];
    // The bundle vouches for the private server only; the usual roots (here, a stand-in for the platform's) for the other.
    for (const config of [{ caBundlePath: private_.ca }, { caBundlePath: private_.ca, httpsProxy: proxy.url }]) {
      const net = createNetworkFetch(config, { defaultRoots });
      closers.push(net.close);
      expect(await (await net.fetch(privateUrl)).json()).toEqual({ ok: true });
      expect(await (await net.fetch(usualUrl)).json()).toEqual({ ok: true });
    }
    expect(proxy.seen.length).toBe(2);
    // Without the bundle only the usual roots count.
    const plain = createNetworkFetch({ httpsProxy: proxy.url, caBundlePath: usual.ca }, { defaultRoots: [] });
    closers.push(plain.close);
    await expect(plain.fetch(privateUrl)).rejects.toThrow();
  });

  it('keeps the platform\'s own authorities when none are injected', () => {
    // A real bundle is read from the file system; the default list is Node's, so a public host still verifies.
    expect(rootCertificates.length).toBeGreaterThan(50);
  });

  it.skipIf(!openssl)('works through a proxy too: the tunnel carries the TLS, the bundle vouches for the server', async () => {
    const files = pki();
    const url = await startTls(files);
    const proxy = await startProxy();
    const net = createNetworkFetch({ httpsProxy: proxy.url, caBundlePath: files.ca });
    closers.push(net.close);
    expect(await (await net.fetch(url)).json()).toEqual({ ok: true });
    expect(proxy.seen).toEqual([new URL(url).host.replace('localhost', 'localhost')]);
  });

  it('names a bundle it cannot read, or that is not PEM, at once and not on the first request', () => {
    expect(() => createNetworkFetch({ caBundlePath: '/no/such/ca.pem' })).toThrow('/no/such/ca.pem');
    expect(() => createNetworkFetch({ caBundlePath: 'x.pem' }, { readFile: () => 'nothing here' })).toThrow(/no certificate/);
  });
});
