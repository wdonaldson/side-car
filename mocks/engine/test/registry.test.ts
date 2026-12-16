import { REVIEW_ENGINE_CONTRACT_VERSION, type ReviewEngine } from '@prdash/contracts';
import { createRegistry } from '@prdash/core';
import { describe, expect, it } from 'vitest';
import { createMockEngine } from '../src/index.js';
import { defaultScenarioJson } from './helpers.js';

describe('registration', () => {
  it('registers in the review-engine registry at the host version, as "mock"', () => {
    const engines = createRegistry<ReviewEngine>({ contract: 'review-engine', hostVersion: REVIEW_ENGINE_CONTRACT_VERSION });
    const engine = createMockEngine({ scenario: defaultScenarioJson(), stepMs: 0 });
    engines.register(engine);
    expect(engines.get('mock')).toBe(engine);
  });

  it('reads the default scenario file when none is given', () => {
    expect(createMockEngine().id).toBe('mock');
  });
});
