// The data kinds `urgency` and `auto-review`: the schema kit over valid criteria and the ones it must refuse (F00 T028; F17 owns the full schema).

import { criterionKindsContract } from '../src/criteria.kit.js';

const when = { fact: 'wait.hours', op: 'lte', value: 24 };
const base = { schemaVersion: '1.0.0', version: 1, label: 'Sample', enabled: true, when };
criterionKindsContract('urgency and auto-review', () => ({
  valid: [
    { ...base, id: 'urgent-waiting', kind: 'urgency', then: { urgency: 'now' } },
    { ...base, id: 'auto-small', kind: 'auto-review', on: ['pr.opened', 'pr.updated'], then: { backfill: false } },
    { ...base, id: 'nested', kind: 'urgency', when: { all: [when, { any: [when, { not: when }] }, { anyFile: { fact: 'file.path', op: 'glob', value: 'src/**' } }] } },
  ],
  invalid: [
    { name: 'an urgency that posts', criterion: { ...base, id: 'x', kind: 'urgency', then: { post: 'ping' } }, problem: /no criterion can post, approve, merge/ },
    { name: 'an auto-review that approves', criterion: { ...base, id: 'x', kind: 'auto-review', on: ['pr.opened'], then: { approve: true } }, problem: /then\.approve is refused/ },
    { name: 'an auto-review with backfill on', criterion: { ...base, id: 'x', kind: 'auto-review', on: ['pr.opened'], then: { backfill: true } }, problem: /backfill must be false/ },
    { name: 'an auto-review with no trigger', criterion: { ...base, id: 'x', kind: 'auto-review' }, problem: /needs `on`/ },
    { name: 'an urgency with a trigger', criterion: { ...base, id: 'x', kind: 'urgency', on: ['pr.opened'] }, problem: /only for an auto-review/ },
    { name: 'an urgency level that is not one', criterion: { ...base, id: 'x', kind: 'urgency', then: { urgency: 'whenever' } }, problem: /then\.urgency must be one of/ },
    { name: 'an unknown then key', criterion: { ...base, id: 'x', kind: 'urgency', then: { colour: 'red' } }, problem: /then\.colour is not part of the urgency schema/ },
    { name: 'a fast-path that reads an ai fact', criterion: { ...base, id: 'x', kind: 'fast-path', when: { fact: 'ai.highestSeverity', op: 'eq', value: 'low' } }, problem: /ai origin is quarantined/ },
    { name: 'a condition nested nine deep', criterion: { ...base, id: 'x', kind: 'urgency', when: Array.from({ length: 9 }).reduce<unknown>((c) => ({ not: c }), when) }, problem: /is 10 deep; the limit is 8/ },
    { name: 'more than 64 nodes', criterion: { ...base, id: 'x', kind: 'urgency', when: { all: Array.from({ length: 70 }, () => when) } }, problem: /nodes; the limit is 64/ },
    { name: 'a version that is not a whole number', criterion: { ...base, id: 'x', kind: 'urgency', version: 0 }, problem: /version must be a whole number/ },
    { name: 'a kind that does not exist', criterion: { ...base, id: 'x', kind: 'gossip' }, problem: /kind must be one of/ },
  ],
}));
