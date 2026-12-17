import { describe, expect, it } from 'vitest';
import { GITHUB_EDITIONS, githubEdition, normaliseGithubUrl } from '../domain/editions.js';

// F01 T008, plan D9: the host's edition decides the API layout. Never an `if` on the host name in the mapping code.

describe('GitHub editions', () => {
  it('lists the three the connector speaks in v0.1', () => {
    expect(GITHUB_EDITIONS).toEqual(['github.com', 'ghec', 'ghes']);
  });

  it('github.com: the API is api.github.com, GraphQL at /graphql, hosts keyed by github.com', () => {
    const e = githubEdition('github.com');
    expect(e.rest('https://github.com')).toBe('https://api.github.com');
    expect(e.graphql('https://github.com')).toBe('https://api.github.com/graphql');
    expect(e.host('https://github.com')).toBe('github.com');
  });

  it('Enterprise Cloud with data residency: api.<tenant>.ghe.com', () => {
    const e = githubEdition('ghec');
    expect(e.rest('https://contoso.ghe.com')).toBe('https://api.contoso.ghe.com');
    expect(e.graphql('https://contoso.ghe.com')).toBe('https://api.contoso.ghe.com/graphql');
    expect(e.host('https://contoso.ghe.com')).toBe('contoso.ghe.com');
  });

  it('Enterprise Server: REST under /api/v3 and GraphQL at /api/graphql on the instance itself', () => {
    const e = githubEdition('ghes');
    expect(e.rest('https://ghe.contoso.test')).toBe('https://ghe.contoso.test/api/v3');
    expect(e.graphql('https://ghe.contoso.test')).toBe('https://ghe.contoso.test/api/graphql');
    expect(e.host('https://ghe.contoso.test')).toBe('ghe.contoso.test');
    expect(e.host('https://ghe.contoso.test:8443')).toBe('ghe.contoso.test:8443');
  });

  it('treats no edition as github.com and refuses one it does not know', () => {
    expect(githubEdition(undefined).id).toBe('github.com');
    expect(() => githubEdition('ado-services')).toThrow(/edition/);
    expect(() => githubEdition('ghes-2')).toThrow(/edition/);
  });
});

describe('normaliseGithubUrl: what the user typed, as the source stores it', () => {
  it('drops the path, the trailing slash, a typed api. host or /api/v3, and lower-cases the host', () => {
    expect(normaliseGithubUrl('github.com', 'https://GitHub.com/')).toBe('https://github.com');
    expect(normaliseGithubUrl('github.com', 'https://api.github.com')).toBe('https://github.com');
    expect(normaliseGithubUrl('github.com', 'github.com')).toBe('https://github.com');
    expect(normaliseGithubUrl('ghes', 'https://ghe.contoso.test/api/v3/')).toBe('https://ghe.contoso.test');
    expect(normaliseGithubUrl('ghes', 'ghe.contoso.test/some/page')).toBe('https://ghe.contoso.test');
    expect(normaliseGithubUrl('ghec', 'https://api.contoso.ghe.com')).toBe('https://contoso.ghe.com');
  });

  it('refuses plain http except to this machine, a URL with credentials in it, and the wrong host for the edition', () => {
    expect(() => normaliseGithubUrl('ghes', 'http://ghe.contoso.test')).toThrow(/https/);
    expect(normaliseGithubUrl('ghes', 'http://127.0.0.1:8080')).toBe('http://127.0.0.1:8080');
    expect(normaliseGithubUrl('ghes', 'http://localhost:8080')).toBe('http://localhost:8080');
    expect(() => normaliseGithubUrl('ghes', 'https://user:pass@ghe.contoso.test')).toThrow(/credentials/);
    expect(() => normaliseGithubUrl('ghec', 'https://github.com')).toThrow(/ghe\.com/);
    expect(() => normaliseGithubUrl('github.com', 'https://ghe.contoso.test')).toThrow(/github\.com/);
    expect(() => normaliseGithubUrl('ghes', 'not a url')).toThrow(/URL/);
    expect(() => normaliseGithubUrl('ghes', 'ftp://ghe.contoso.test')).toThrow(/https/);
  });

  it('never puts the typed value in the error when it carried credentials', () => {
    try {
      normaliseGithubUrl('ghes', 'https://user:hunter2@ghe.contoso.test');
    } catch (e) {
      expect(String(e)).not.toContain('hunter2');
    }
  });
});
