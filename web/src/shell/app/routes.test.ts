import { describe, expect, it } from 'vitest';
import { FOCUS, formatPlace, parsePlace, placeLabel, samePlace, titleOf } from './routes.js';

describe('places and addresses (AC-F18-4.1)', () => {
  it('opens Focus for an empty, unknown or broken address', () => {
    for (const hash of ['', '#', '#tab=nothing', '#review=2', '#%%%']) expect(parsePlace(hash)).toEqual(FOCUS);
  });

  it('reads a tab and keeps its other parameters in order', () => {
    expect(parsePlace('#tab=settings&scope=global&stab=agent')).toEqual({ tab: 'settings', params: { scope: 'global', stab: 'agent' } });
    expect(parsePlace('tab=queue&q=billing%20api')).toEqual({ tab: 'queue', params: { q: 'billing api' } });
  });

  it('round-trips: what is written is what is read', () => {
    for (const hash of ['#tab=focus', '#tab=queue&q=a+b', '#tab=settings&scope=global&stab=agent', '#tab=about', '#tab=health']) {
      expect(formatPlace(parsePlace(hash))).toBe(hash);
    }
  });

  it('drops empty parameters', () => {
    expect(formatPlace({ tab: 'queue', params: { q: '' } })).toBe('#tab=queue');
  });

  it('compares places by address', () => {
    expect(samePlace(parsePlace('#tab=queue'), { tab: 'queue', params: {} })).toBe(true);
    expect(samePlace(parsePlace('#tab=queue&q=x'), parsePlace('#tab=queue'))).toBe(false);
  });

  it('labels places and titles the page', () => {
    expect(placeLabel(parsePlace('#tab=queue'))).toBe('Full queue');
    expect(titleOf(FOCUS)).toBe('PR Review Dash');
    expect(titleOf(parsePlace('#tab=about'))).toBe('About · PR Review Dash');
  });
});
