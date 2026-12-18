import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repo } from '../src/sections/service/test/pm2-helpers.js';

// #815: the service handle's `url` carries the per-launch token, for callers inside the process. Foreground mode (`npm start`,
// `prdash run`) prints where the app is to a terminal that may be scrolled back or captured, so it prints the address without the token
// and leaves opening the browser to the launch code (ADR-0005, ADR-0020).
const foreground = readFileSync(join(repo, 'server/src/bin/foreground.ts'), 'utf8');

describe('foreground mode and the launch token', () => {
  it('never prints or logs the handle url', () => {
    const uses = foreground.split('\n').filter((l) => /service\.url/.test(l) && !/^\s*(\/\/|\*)/.test(l));
    // The one use is the call that strips the token.
    expect(uses).toHaveLength(1);
    expect(uses[0]).toMatch(/addressWithoutToken\(service\.url\)/);
  });

  it('prints the stripped address, and the one-time launch address when the browser could not be started', () => {
    expect(foreground).toMatch(/running in the foreground: \$\{address\}/);
    expect(foreground).toMatch(/opened\.url/);
    expect(foreground).not.toMatch(/\$\{service\.url\}/);
  });
});
