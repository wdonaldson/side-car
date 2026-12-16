/**
 * A small JSON Schema validator for the repository's own manifests. It supports only the keywords our schemas use:
 * type, enum, const, pattern, minLength, minimum, maximum, required, properties, additionalProperties, items,
 * minItems, uniqueItems. No dependency, so the check runs before anything else is installed.
 */

export interface Schema {
  readonly type?: 'object' | 'array' | 'string' | 'integer' | 'number' | 'boolean';
  readonly enum?: readonly unknown[];
  readonly const?: unknown;
  readonly pattern?: string;
  readonly minLength?: number;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly required?: readonly string[];
  readonly properties?: Readonly<Record<string, Schema>>;
  readonly additionalProperties?: boolean;
  readonly items?: Schema;
  readonly minItems?: number;
  readonly uniqueItems?: boolean;
}

const kindOf = (value: unknown): string => {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
};

const matchesType = (type: NonNullable<Schema['type']>, value: unknown): boolean => {
  switch (type) {
    case 'integer':
      return Number.isInteger(value);
    case 'number':
      return typeof value === 'number';
    default:
      return kindOf(value) === type;
  }
};

const show = (value: unknown): string => JSON.stringify(value);

/** Returns one message per violation, each starting with the path of the value (`$` is the root). */
export function validateSchema(schema: Schema, value: unknown, path = '$'): string[] {
  const errors: string[] = [];

  if (schema.type !== undefined && !matchesType(schema.type, value)) {
    return [`${path}: expected ${schema.type}, got ${kindOf(value)}`];
  }
  if (schema.const !== undefined && value !== schema.const) {
    errors.push(`${path}: ${show(value)} is not ${show(schema.const)}`);
  }
  if (schema.enum !== undefined && !schema.enum.includes(value)) {
    errors.push(`${path}: ${show(value)} is not one of ${schema.enum.map(show).join(', ')}`);
  }
  if (typeof value === 'string') {
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) {
      errors.push(`${path}: ${show(value)} does not match pattern ${schema.pattern}`);
    }
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errors.push(`${path}: is shorter than ${schema.minLength} character${schema.minLength === 1 ? '' : 's'}`);
    }
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${path}: ${value} is below the minimum ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${path}: ${value} is above the maximum ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      errors.push(`${path}: has ${value.length} items, needs at least ${schema.minItems}`);
    }
    if (schema.uniqueItems === true) {
      const seen = new Set<string>();
      for (const item of value) {
        const key = show(item);
        if (seen.has(key)) {
          errors.push(`${path}: items must be unique, ${key} repeats`);
          break;
        }
        seen.add(key);
      }
    }
    const itemSchema = schema.items;
    if (itemSchema !== undefined) value.forEach((item, i) => errors.push(...validateSchema(itemSchema, item, `${path}[${i}]`)));
  }
  if (kindOf(value) === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of schema.required ?? []) {
      if (!(key in record)) errors.push(`${path}: missing required property "${key}"`);
    }
    const properties = schema.properties ?? {};
    for (const [key, child] of Object.entries(record)) {
      const childSchema = properties[key];
      if (childSchema !== undefined) errors.push(...validateSchema(childSchema, child, `${path}.${key}`));
      else if (schema.additionalProperties === false) errors.push(`${path}: unknown property "${key}"`);
    }
  }
  return errors;
}
