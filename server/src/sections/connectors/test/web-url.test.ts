import { describe, expect, it } from 'vitest';
import { webUrlOf } from '../domain/web-url.js';

// F05 T016, AC-F05-3.1, FR-016: the one address of a PR on its platform, both platforms, self-hosted addresses, encoded names.
// It is built from the source's address and the repository and number, never from PR text.

const gh = (baseUrl: string) => ({ platform: 'github' as const, baseUrl });
const ado = (baseUrl: string) => ({ platform: 'ado' as const, baseUrl });

describe('webUrlOf', () => {
  it('builds a GitHub address from the owner, repository and number', () => {
    expect(webUrlOf(gh('https://github.com'), 'acme/api', 12)).toBe('https://github.com/acme/api/pull/12');
  });

  it('builds an Azure DevOps address under the organisation, from the project and repository', () => {
    expect(webUrlOf(ado('https://dev.azure.com/contoso'), 'Payments/ledger', 7)).toBe('https://dev.azure.com/contoso/Payments/_git/ledger/pullrequest/7');
  });

  it('follows a self-hosted address: GitHub Enterprise Server by its origin, Azure DevOps Server by its collection path', () => {
    expect(webUrlOf(gh('https://ghe.contoso.test/'), 'acme/api', 3)).toBe('https://ghe.contoso.test/acme/api/pull/3');
    expect(webUrlOf(gh('http://127.0.0.1:4010'), 'acme/api', 3)).toBe('http://127.0.0.1:4010/acme/api/pull/3');
    expect(webUrlOf(ado('https://tfs.contoso.test/tfs/DefaultCollection/'), 'Payments/ledger', 7)).toBe('https://tfs.contoso.test/tfs/DefaultCollection/Payments/_git/ledger/pullrequest/7');
  });

  it('encodes names with spaces and other reserved characters, one path segment each', () => {
    expect(webUrlOf(ado('https://dev.azure.com/contoso'), 'Billing Platform/billing api', 2003)).toBe('https://dev.azure.com/contoso/Billing%20Platform/_git/billing%20api/pullrequest/2003');
    expect(webUrlOf(gh('https://github.com'), 'acme/we?ird#name', 1)).toBe('https://github.com/acme/we%3Fird%23name/pull/1');
  });

  it('puts nothing but the source address, the repository and the number in the address', () => {
    const url = webUrlOf(gh('https://github.com'), 'acme/api', 5);
    expect(new URL(url).search).toBe('');
    expect(new URL(url).hash).toBe('');
  });

  it('never throws on a source address that is not a web address; the result is not a web address, so no link is made from it', () => {
    expect(() => webUrlOf(gh('not a url'), 'acme/api', 1)).not.toThrow();
    expect(webUrlOf(gh('not a url'), 'acme/api', 1).startsWith('http')).toBe(false);
    expect(webUrlOf(ado('javascript:alert(1)'), 'P/r', 1).startsWith('javascript:')).toBe(true);
  });
});
