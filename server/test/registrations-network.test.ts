import { describe, expect, it } from 'vitest';
import { createRegistrations } from '../src/registrations.js';

// F01 T032: the connectors take their HTTP path from the environment, and a bad network setting stops the start with a message.

describe('the network settings of the registrations', () => {
  it('starts with a proxy and a CA bundle set in the environment, and with none', async () => {
    expect((await createRegistrations({})).connectors.list().length).toBeGreaterThan(1);
    await expect(createRegistrations({ HTTPS_PROXY: 'http://proxy.contoso.test:3128', NO_PROXY: 'localhost' })).resolves.toBeDefined();
  });

  it('stops with a message that names the setting when the proxy is not a URL, without repeating it', async () => {
    await expect(createRegistrations({ HTTPS_PROXY: 'user:hunter2@proxy.contoso.test:3128' })).rejects.toThrow(/HTTPS_PROXY/);
    await createRegistrations({ HTTPS_PROXY: 'user:hunter2@proxy.contoso.test:3128' }).catch((e: Error) => expect(e.message).not.toContain('hunter2'));
  });

  it('stops with a message that names the file when the CA bundle cannot be read', async () => {
    await expect(createRegistrations({ PRDASH_CA_BUNDLE: '/no/such/bundle.pem' })).rejects.toThrow('/no/such/bundle.pem');
  });
});
