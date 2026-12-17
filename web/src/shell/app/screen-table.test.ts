import { describe, expect, it } from 'vitest';
import type { ScreenRegistration } from '@prdash/shared';
import { screenTable, toPlace } from './screen-table.js';

const Fake = () => null;
const reg = (over: Partial<ScreenRegistration<() => null>> = {}): ScreenRegistration<() => null> => ({ tab: 'queue', label: 'Full queue', component: Fake, ...over });

describe('screen table (F02 decision 13)', () => {
  it('is empty when no section registers a screen', () => {
    expect(screenTable([]).size).toBe(0);
    expect(screenTable(undefined).size).toBe(0);
  });

  it('keys each registration by its tab', () => {
    const table = screenTable([reg(), reg({ tab: 'history', label: 'History' })]);
    expect([...table.keys()]).toEqual(['queue', 'history']);
    expect(table.get('queue')?.component).toBe(Fake);
  });

  it('refuses two screens for one tab, naming the tab', () => {
    expect(() => screenTable([reg(), reg()])).toThrow(/queue.*twice|twice.*queue/i);
  });

  it('refuses a label that is not the name the navigation uses', () => {
    expect(() => screenTable([reg({ label: 'Queue' })])).toThrow(/Full queue/);
  });

  it('refuses a tab the shell owns or does not have', () => {
    expect(() => screenTable([reg({ tab: 'settings' as never, label: 'Settings' })])).toThrow(/settings/);
    expect(() => screenTable([reg({ tab: 'nope' as never })])).toThrow(/nope/);
  });
});

describe('toPlace', () => {
  it('turns a section\'s place into the shell\'s, and an unknown tab into Focus', () => {
    expect(toPlace({ tab: 'queue', params: { q: 'a' } })).toEqual({ tab: 'queue', params: { q: 'a' } });
    expect(toPlace({ tab: 'bogus', params: { q: 'a' } })).toEqual({ tab: 'focus', params: {} });
  });
});
