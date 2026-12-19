import { describe, expect, it } from 'vitest';
import { CONTRIBUTIONS } from '../src/compose/index.js';
import { criteriaContribution } from '../src/compose/criteria.contribution.js';
import { queueContribution } from '../src/compose/queue.contribution.js';

// F17 T024 (AC-F17-2.2): the queue contribution adds the criteria matcher to the criteria routes the criteria contribution mounted
// (`criteria: { ...criteria.handlers, matcher }`), and `serviceCompose` merges contributions in this order with `Object.assign`. If the
// criteria contribution came after the queue's, it would replace that entry and the editor's preview and explain routes would answer 404.
// `criteria-mount.test.ts` proves the routes work end to end; this names the rule when the order changes.

describe('the order the service contributions compose in', () => {
  it('composes the criteria contribution before the queue contribution, which adds the matcher to its routes @AC-F17-2.2', () => {
    const criteria = CONTRIBUTIONS.indexOf(criteriaContribution);
    const queue = CONTRIBUTIONS.indexOf(queueContribution);
    expect(criteria, 'the criteria contribution is listed').toBeGreaterThanOrEqual(0);
    expect(queue, 'the queue contribution is listed').toBeGreaterThanOrEqual(0);
    expect(criteria, 'queue.contribution.ts adds the matcher to the routes criteria.contribution.ts mounts, so it must merge after it').toBeLessThan(queue);
  });
});
