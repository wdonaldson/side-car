import { describe, expect, it } from 'vitest';
import {
  alertProblems, channelProblems, criterionProblems, explanationProblems, factDefinitionProblems, focusApplyProblems, operatorProblems,
  rankingScoreProblems, settingDefinitionProblems,
} from '../src/extension-shapes.kit.js';
import { Type } from '@sinclair/typebox';

// The checks the extension-point kits run, tried on good and bad shapes here so a kit that stopped catching a violation fails
// in this file, and so a failing kit names the field that is wrong.

describe('explanationProblems', () => {
  it('accepts text with data, and refuses empty text, a token-shaped value and a non-object', () => {
    expect(explanationProblems({ text: 'Waiting a day.', data: { hours: 30 } }, 'why')).toEqual([]);
    expect(explanationProblems({ text: ' ' }, 'why')).toEqual(['why.text must be a non-empty string']);
    expect(explanationProblems({ text: 'token ghp_abcdefghijklmnopqrstuvwxyz0123456789' }, 'why')).toEqual(['why.text holds a token-shaped value']);
    expect(explanationProblems('because', 'why')).toHaveLength(1);
    expect(explanationProblems({ text: 'x', data: [] }, 'why')).toEqual(['why.data must be an object']);
  });
});

describe('rankingScoreProblems', () => {
  const why = { text: 'a reason' };
  it('accepts null and a finite score with a reason', () => {
    expect(rankingScoreProblems(null, false)).toEqual([]);
    expect(rankingScoreProblems({ points: -5, why }, false)).toEqual([]);
  });
  it('refuses a score with no reason, a non-finite score, and an AI signal that lowers', () => {
    expect(rankingScoreProblems({ points: 5 }, false)).toEqual(['score.why must be an explanation, { text, data? }']);
    expect(rankingScoreProblems({ points: Number.NaN, why }, false)).toEqual(['score.points must be a finite number']);
    expect(rankingScoreProblems({ points: -1, why }, true)[0]).toMatch(/may only raise/);
    expect(rankingScoreProblems({ points: 0, why }, true)).toEqual([]);
  });
});

describe('focusApplyProblems', () => {
  it('needs a reason and a card line', () => {
    expect(focusApplyProblems(null)).toEqual([]);
    expect(focusApplyProblems({ why: { text: 'r' }, card: 'Review requested' })).toEqual([]);
    expect(focusApplyProblems({ why: { text: 'r' }, card: '' })).toEqual(['card must be a non-empty string']);
    expect(focusApplyProblems({ card: 'x' })).toHaveLength(1);
  });
});

describe('channelProblems', () => {
  it('refuses a channel that is on by default and a destination with no purpose', () => {
    expect(channelProblems({ defaultOn: false, destinations: [] })).toEqual([]);
    expect(channelProblems({ defaultOn: true, destinations: [] })[0]).toMatch(/opt-in/);
    expect(channelProblems({ defaultOn: false, destinations: [{ host: 'hooks.example.test' }] })).toEqual(['destinations[0] must have a host and a purpose']);
    expect(channelProblems({ defaultOn: false, destinations: 'none' })[0]).toMatch(/must be an array/);
  });
});

describe('alertProblems', () => {
  it('refuses a repeated id, an urgency outside now, today, soon, and a missing reason', () => {
    const ok = { id: 'a', urgency: 'now', why: { text: 'r' } };
    expect(alertProblems([ok])).toEqual([]);
    expect(alertProblems([ok, ok])).toEqual(['alerts[1].id "a" is listed twice']);
    expect(alertProblems([{ ...ok, urgency: 'later' }])[0]).toMatch(/urgency must be one of now, today, soon/);
    expect(alertProblems([{ id: 'b', urgency: 'soon' }])).toHaveLength(1);
    expect(alertProblems('none')).toEqual(['alerts() must resolve to an array']);
  });
});

describe('factDefinitionProblems', () => {
  const fact = { id: 'size.linesChanged', type: 'int', label: 'Lines', description: 'Lines changed.', example: 10, origin: 'platform', stratum: 0, section: 'facts', viewerRelative: false, platforms: ['github'] };
  it('accepts a complete fact and an enum with its values', () => {
    expect(factDefinitionProblems(fact, 'f')).toEqual([]);
    expect(factDefinitionProblems({ ...fact, id: 'pr.state', type: 'enum', enumValues: ['open'] }, 'f')).toEqual([]);
    expect(factDefinitionProblems({ ...fact, id: 'platform' }, 'f')).toEqual([]);
  });
  it.each([
    ['an id that is not a dotted name', { id: 'Lines' }, /look like/],
    ['an id with a space', { id: 'size lines' }, /look like/],
    ['an unknown type', { type: 'number' }, /type must be one of/],
    ['an enum with no values', { type: 'enum' }, /enumValues must list/],
    ['values on a non-enum', { enumValues: ['a'] }, /only for an enum/],
    ['a stratum out of range', { stratum: 5 }, /stratum must be 0 to 4/],
    ['no platforms', { platforms: [] }, /platforms must list/],
    ['an ai fact outside ai.*', { origin: 'ai' }, /must be named ai\./],
    ['no description', { description: '' }, /description must be a non-empty/],
  ])('refuses %s', (_name, patch, message) => {
    expect(factDefinitionProblems({ ...fact, ...patch }, 'f').join('\n')).toMatch(message);
  });
});

describe('operatorProblems', () => {
  it('needs a name, fact types and a template that names the fact', () => {
    expect(operatorProblems({ op: 'lte', appliesTo: ['int'], template: '{label} is at most {value}' })).toEqual([]);
    expect(operatorProblems({ op: 'Less Than', appliesTo: [], template: 'at most' }).join('\n')).toMatch(/short name[\s\S]*appliesTo[\s\S]*\{label\}/);
  });
});

describe('settingDefinitionProblems', () => {
  const def = { key: 'sample.pollMinutes', schema: Type.Integer(), default: 5, minScope: 'source', globalOnly: false, combine: 'nearest', tab: 'Sources', since: '0.1.0' };
  it('accepts a complete definition', () => {
    expect(settingDefinitionProblems(def)).toEqual([]);
  });
  it.each([
    ['a key with no section', { key: 'pollMinutes' }, /<section>\.<name>/],
    ['an unknown scope', { minScope: 'team' }, /minScope must be one of/],
    ['a globalOnly key that a lower scope may override', { globalOnly: true, minScope: 'repo' }, /globalOnly setting must have minScope "global"/],
    ['an unknown combine rule', { combine: 'sum' }, /combine must be one of/],
    ['no tab', { tab: '' }, /tab must name/],
    ['no version', { since: 'soon' }, /since must be the app version/],
    ['a secret reference holding a value', { secretRef: true, default: 'hunter2' }, /holds a reference, never a secret/],
  ])('refuses %s', (_name, patch, message) => {
    expect(settingDefinitionProblems({ ...def, ...patch }).join('\n')).toMatch(message);
  });
});

describe('criterionProblems', () => {
  const when = { fact: 'wait.hours', op: 'lte', value: 24 };
  const urgency = { schemaVersion: '1.0.0', id: 'u', kind: 'urgency', version: 1, label: 'U', enabled: true, when, then: { urgency: 'today' } };
  it('accepts an urgency and an auto-review criterion', () => {
    expect(criterionProblems(urgency)).toEqual([]);
    expect(criterionProblems({ ...urgency, kind: 'auto-review', on: ['pr.opened'], then: { backfill: false } })).toEqual([]);
    // The `then` the built-in rules carry: a review to queue (the criteria schema requires it), and a chip on an urgency.
    expect(criterionProblems({ ...urgency, kind: 'auto-review', on: ['pr.opened'], then: { review: { model: 'tier', preset: 'standard' }, backfill: false } })).toEqual([]);
    expect(criterionProblems({ ...urgency, then: { urgency: 'now', chip: 'Incident' } })).toEqual([]);
  });
  it('counts a quantifier as a level and a node, and names a condition that is none of the shapes', () => {
    expect(criterionProblems({ ...urgency, when: { allFiles: when } })).toEqual([]);
    expect(criterionProblems({ ...urgency, when: { all: [] } })[0]).toMatch(/non-empty list/);
    expect(criterionProblems({ ...urgency, when: { maybe: true } })[0]).toMatch(/is not all, any, not/);
  });
  it('lets no kind carry a write in its then', () => {
    for (const key of ['post', 'approve', 'merge', 'setReviewers', 'comment']) {
      expect(criterionProblems({ ...urgency, then: { [key]: true } }).join('\n'), key).toMatch(/no criterion can post, approve, merge/);
    }
  });
});
