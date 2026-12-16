// The criteria operator contract kit, run against the smallest correct implementation (fakes/extension-points.ts). @AC-F00-2.1

import { criteriaOperatorContract } from '../src/criteria.kit.js';
import { lteOperator } from './fakes/extension-points.js';

criteriaOperatorContract('lte', () => ({
  operator: lteOperator,
  cases: [{ value: 24, fact: 12, expect: true }, { value: 24, fact: 24, expect: true }, { value: 24, fact: 30, expect: false }],
}));
