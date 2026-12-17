import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repo } from '../src/sections/service/test/pm2-helpers.js';

// F01 T045: the PM2 worker and the foreground process (`npm start`, `prdash run`) build their worker the same way, with the
// registered connectors, so Sync now polls under either. The registry is empty until T031 registers the GitHub connector, so
// what a poll does with it cannot be seen yet; this proves the two bins cannot drift, and the end-to-end proof (a source on the mock
// GitHub polled by the foreground worker) lands with T031.
const bin = (name: string): string => readFileSync(join(repo, 'server/src/bin', name), 'utf8');
const wiring = (src: string): string => /workerCompose\(\{([^}]*)\}\)/.exec(src)?.[1] ?? '';

describe('the worker the bins build', () => {
  it.each(['worker.ts', 'foreground.ts'])('%s passes the registered connectors to workerCompose', (file) => {
    const keys = wiring(bin(file)).split(',').map((k) => k.trim().split(':')[0]?.trim());
    expect(keys).toContain('connectors');
  });
});
