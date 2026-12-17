import { describe, expect, it } from 'vitest';
import { ADO_EDITIONS, adoEdition, normaliseAdoUrl } from '../domain/ado-editions.js';

// F01 T009, plan D9: the edition decides the api-version and what keys a source. Never an `if` on the host name.

describe('Azure DevOps editions', () => {
  it('lists the two profiles, Server being a profile only until after v0.1', () => {
    expect(ADO_EDITIONS).toEqual(['ado-services', 'ado-server']);
  });

  it('Services: the organisation URL is the root, REST 7.1, scopes keyed by host and organisation', () => {
    const e = adoEdition('ado-services');
    expect(e.apiVersion).toBe('7.1');
    expect(e.rest('https://dev.azure.com/contoso/')).toBe('https://dev.azure.com/contoso');
    expect(e.host('https://dev.azure.com/contoso')).toBe('dev.azure.com/contoso');
    expect(e.vouchesForEmail).toBe(true);
  });

  it('Server: the collection is part of the root, REST 7.0, no claim that a sign-in name is an address', () => {
    const e = adoEdition('ado-server');
    expect(e.apiVersion).toBe('7.0');
    expect(e.rest('https://tfs.contoso.test/tfs/DefaultCollection')).toBe('https://tfs.contoso.test/tfs/DefaultCollection');
    expect(e.host('https://tfs.contoso.test/DefaultCollection')).toBe('tfs.contoso.test/DefaultCollection');
    expect(e.vouchesForEmail).toBe(false);
  });

  it('treats no edition as Services and refuses one it does not know', () => {
    expect(adoEdition(undefined).id).toBe('ado-services');
    expect(() => adoEdition('ghes')).toThrow(/edition/);
  });
});

describe('normaliseAdoUrl: what the user typed, as the source stores it', () => {
  it.each([
    ['dev.azure.com/contoso', 'https://dev.azure.com/contoso'],
    ['https://dev.azure.com/contoso/', 'https://dev.azure.com/contoso'],
    ['https://DEV.azure.com/contoso/Billing%20Platform/_git/api?x=1#y', 'https://dev.azure.com/contoso'],
    ['https://dev.azure.com/contoso/_apis/projects', 'https://dev.azure.com/contoso'],
    ['https://contoso.visualstudio.com', 'https://dev.azure.com/contoso'],
    ['http://127.0.0.1:4020/contoso', 'http://127.0.0.1:4020/contoso'],
  ])('Services: %s', (typed, stored) => {
    expect(normaliseAdoUrl('ado-services', typed)).toBe(stored);
  });

  it('Services: needs the organisation, and the hosted service', () => {
    expect(() => normaliseAdoUrl('ado-services', 'dev.azure.com')).toThrow(/organisation/);
    expect(() => normaliseAdoUrl('ado-services', 'https://tfs.contoso.test/DefaultCollection')).toThrow(/Azure DevOps Server/);
  });

  it('Server: keeps the collection, and a virtual directory before it', () => {
    expect(normaliseAdoUrl('ado-server', 'https://tfs.contoso.test/DefaultCollection/')).toBe('https://tfs.contoso.test/DefaultCollection');
    expect(normaliseAdoUrl('ado-server', 'tfs.contoso.test/tfs/Default%20Collection/_apis')).toBe('https://tfs.contoso.test/tfs/Default%20Collection');
    expect(() => normaliseAdoUrl('ado-server', 'https://tfs.contoso.test')).toThrow(/collection/);
  });

  it('refuses a token sent in the clear off this machine, credentials in the URL, and what is not a URL, without echoing it', () => {
    expect(() => normaliseAdoUrl('ado-services', 'http://dev.azure.com/contoso')).toThrow(/https/);
    expect(() => normaliseAdoUrl('ado-server', 'http://tfs.contoso.test/DefaultCollection')).toThrow(/https/);
    let message = '';
    try {
      normaliseAdoUrl('ado-services', 'https://user:hunter2@dev.azure.com/contoso');
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toMatch(/credentials/);
    expect(message).not.toContain('hunter2');
    expect(() => normaliseAdoUrl('ado-services', 'https://')).toThrow(/not a URL/);
  });
});
