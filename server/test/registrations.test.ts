import { describe, expect, it } from 'vitest';
import { connectors, engines } from '../src/registrations.js';

describe('registrations', () => {
  it('exports one registry per wired contract, empty for now', () => {
    expect(connectors.contract).toBe('source-connector');
    expect(engines.contract).toBe('review-engine');
    expect(connectors.list()).toEqual([]);
    expect(engines.list()).toEqual([]);
  });
});
