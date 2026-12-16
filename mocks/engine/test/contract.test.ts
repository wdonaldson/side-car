import { reviewEngineContract } from '@prdash/contracts/kits/review-engine';
import { describe } from 'vitest';
import { ENGINE_FAILURES, createMockEngine } from '../src/index.js';
import { defaultScenarioJson, inputFor } from './helpers.js';

// The mock engine is held to the same contract kit as every real engine, in both billing variants, and
// again for every scripted failure so each outcome shape is a valid one.

const scenario = (): unknown => defaultScenarioJson();

describe('mock engine against the ReviewEngine contract', () => {
  reviewEngineContract('mock engine, metered (api key)', () => ({ engine: createMockEngine({ scenario: scenario(), stepMs: 0, billing: 'api-key' }) }));
  reviewEngineContract('mock engine, subscription', () => ({ engine: createMockEngine({ scenario: scenario(), stepMs: 0, billing: 'subscription' }) }));

  for (const failure of ENGINE_FAILURES) {
    for (const billing of ['api-key', 'subscription'] as const) {
      reviewEngineContract(`mock engine, ${billing}, scripted ${failure}`, () => {
        const json = defaultScenarioJson();
        json.engine.scripts.push({ repo: 'contoso/kit', number: 1, failure, turns: 2 });
        const { prompt } = inputFor('contoso/kit', 1);
        return { engine: createMockEngine({ scenario: json, stepMs: 0, billing }), input: { prompt } };
      });
    }
  }
});
