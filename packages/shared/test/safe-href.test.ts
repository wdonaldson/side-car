import { describe, expect, it } from 'vitest';
import { safeHref, webHostOf } from '../src/names.js';

// F05 T016, FR-016: a link is made only from a web address with a host.
describe('safeHref', () => {
  it('keeps an http or https address with a host, unchanged', () => {
    expect(safeHref('https://github.com/a/b/pull/1')).toBe('https://github.com/a/b/pull/1');
    expect(safeHref('http://127.0.0.1:4010/acme/api/pull/3')).toBe('http://127.0.0.1:4010/acme/api/pull/3');
    expect(safeHref('HTTPS://ghe.contoso.test/a/b/pull/1')).toBe('HTTPS://ghe.contoso.test/a/b/pull/1');
  });

  it('refuses a script, a data URL, a file, a relative path and a missing or empty value', () => {
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', 'file:///etc/passwd', '/pull/1', '//evil.example/x', 'github.com/a/b', 'https://', 'http:///x', '', ' https://a.example']) {
      expect(safeHref(bad), bad).toBeUndefined();
    }
    expect(safeHref(undefined)).toBeUndefined();
  });
});

describe('webHostOf', () => {
  it('is the lower-case host of the source address, whatever the port or path', () => {
    expect(webHostOf({ baseUrl: 'https://GitHub.com' })).toBe('github.com');
    expect(webHostOf({ baseUrl: 'https://dev.azure.com/contoso' })).toBe('dev.azure.com');
    expect(webHostOf({ baseUrl: 'http://127.0.0.1:4010/' })).toBe('127.0.0.1');
    expect(webHostOf({ baseUrl: 'https://ghe.contoso.com/api/v3' })).toBe('ghe.contoso.com');
  });

  it('is undefined for an address that is not a web address', () => {
    expect(webHostOf({ baseUrl: 'not a url' })).toBeUndefined();
    expect(webHostOf({ baseUrl: '' })).toBeUndefined();
  });
});
