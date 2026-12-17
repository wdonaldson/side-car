import { describe, expect, it } from 'vitest';
import { aiText, ageText, authorText, focusHash, hours, orNotKnown, plain, reviewHref, safeHref } from './focus-model.js';

describe('plain', () => {
  it('drops control and direction-changing characters and collapses white space', () => {
    expect(plain('a‮b\u0000c\n\n d')).toBe('abc d');
  });
  it('cuts at the maximum with an ellipsis, counting characters', () => {
    expect(plain('x'.repeat(300))).toHaveLength(280);
    expect(plain('x'.repeat(300)).endsWith('…')).toBe(true);
    expect(plain('short', 10)).toBe('short');
  });
  it('leaves markup as it is, for the renderer to show as text', () => {
    expect(plain('<b>hi</b>')).toBe('<b>hi</b>');
  });
});

describe('links', () => {
  it('makes only https addresses', () => {
    expect(safeHref('https://github.com/a/b/pull/1')).toBe('https://github.com/a/b/pull/1');
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'http://x.test', '//x.test']) expect(safeHref(bad)).toBeUndefined();
  });
  it('encodes the PR key in the review address and keeps the filter and selection in the focus address', () => {
    expect(reviewHref('gh:acme/web#7')).toBe('#review=gh%3Aacme%2Fweb%237');
    expect(focusHash({})).toBe('#tab=focus');
    expect(focusHash({ ff: 'owner', sel: 'gh:a/b#1' })).toBe('#tab=focus&ff=owner&sel=gh%3Aa%2Fb%231');
  });
});

describe('unknown facts', () => {
  it('says "not known" and never a default', () => {
    expect(orNotKnown('unknown', (n: number) => String(n))).toBe('not known');
    expect(orNotKnown(0, (n: number) => String(n))).toBe('0');
    expect(ageText('unknown')).toBe('not known');
    expect(ageText(5)).toBe('5h ago');
  });
  it('names an agent whose owner is not known as that, not as having no owner', () => {
    expect(authorText({ kind: 'agent', agent: 'Bot', ownerUnknown: true })).toContain('owner not known yet');
    expect(authorText({ kind: 'agent', agent: 'Bot' })).toContain('no owner');
    expect(authorText({ kind: 'agent', agent: 'Bot', directedBy: 'Sam' })).toContain('directed by Sam');
  });
});

describe('the AI state', () => {
  it('is one of six texts and none says clean', () => {
    const all = [
      aiText({ state: 'findings', high: 1, medium: 0, low: 2, raised: false }),
      aiText({ state: 'none' }),
      aiText({ state: 'not-run' }),
      aiText({ state: 'skipped', reason: 'too large' }),
      aiText({ state: 'queued' }),
      aiText({ state: 'reviewing' }),
    ];
    expect(new Set(all).size).toBe(6);
    expect(all.join(' ')).not.toMatch(/clean|safe|approved/i);
  });
});

describe('hours', () => {
  it('reads as hours, then days from two days', () => {
    expect([hours(0.2), hours(5), hours(47), hours(48), hours(72)]).toEqual(['under 1h', '5h', '47h', '2d', '3d']);
  });
});
