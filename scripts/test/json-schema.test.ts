import { describe, expect, it } from 'vitest';
import { validateSchema } from '../lib/json-schema.js';

const schema = {
  type: 'object',
  required: ['id', 'tier'],
  additionalProperties: false,
  properties: {
    id: { type: 'string', pattern: '^[a-z-]+$' },
    tier: { enum: [1, 2, 'web'] },
    tags: { type: 'array', minItems: 1, uniqueItems: true, items: { type: 'string', minLength: 1 } },
    nested: { type: 'object', required: ['a'], properties: { a: { type: 'integer', minimum: 1 } } },
  },
} as const;

describe('validateSchema', () => {
  it('accepts a valid value', () => {
    expect(validateSchema(schema, { id: 'a-b', tier: 'web', tags: ['x'], nested: { a: 2 } })).toEqual([]);
  });

  it('reports a missing required property with its path', () => {
    expect(validateSchema(schema, { id: 'a' })).toEqual(['$: missing required property "tier"']);
  });

  it('reports an unknown property when additionalProperties is false', () => {
    expect(validateSchema(schema, { id: 'a', tier: 1, extra: true })).toEqual(['$: unknown property "extra"']);
  });

  it('reports type, pattern, enum, minimum, uniqueItems and minItems failures at their paths', () => {
    const errors = validateSchema(schema, { id: 'A', tier: 9, tags: [], nested: { a: 0 } });
    expect(errors).toContain('$.id: "A" does not match pattern ^[a-z-]+$');
    expect(errors).toContain('$.tier: 9 is not one of 1, 2, "web"');
    expect(errors).toContain('$.tags: has 0 items, needs at least 1');
    expect(errors).toContain('$.nested.a: 0 is below the minimum 1');
    expect(validateSchema(schema, { id: 'a', tier: 1, tags: ['x', 'x'] })).toEqual(['$.tags: items must be unique, "x" repeats']);
    expect(validateSchema(schema, { id: 5, tier: 1 })).toEqual(['$.id: expected string, got number']);
  });

  it('checks array items by index', () => {
    expect(validateSchema(schema, { id: 'a', tier: 1, tags: ['x', ''] })).toEqual(['$.tags[1]: is shorter than 1 character']);
  });
});
