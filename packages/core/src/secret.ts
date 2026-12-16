/** What a `Secret` (and a redacted value) prints as, everywhere. */
export const REDACTED = '[secret]';

const INSPECT = Symbol.for('nodejs.util.inspect.custom');

/**
 * A credential held in memory. `toJSON`, `toString`, template strings and Node `inspect` all
 * return `[secret]`; `reveal()` is the only way out and is called only in HTTP-client and
 * spawn adapters (ADR-0005, ADR-0017). The value sits in a private field, so it is not an own
 * property: spreading, `Object.keys` and structured clone do not see it.
 */
export class Secret {
  readonly #value: string;

  constructor(value: string) {
    this.#value = value;
  }

  reveal(): string {
    return this.#value;
  }

  toJSON(): string {
    return REDACTED;
  }

  toString(): string {
    return REDACTED;
  }

  [Symbol.toPrimitive](): string {
    return REDACTED;
  }

  [INSPECT](): string {
    return REDACTED;
  }
}

export const isSecret = (value: unknown): value is Secret => value instanceof Secret;

/** A token shape, named so a scan can say which kind it found. */
export interface TokenPattern {
  readonly name: string;
  readonly pattern: RegExp;
}

/** Token shapes the logger scrubs from any string and `check:secrets` looks for. Shared so the two stay in step. */
export const TOKEN_PATTERNS: readonly TokenPattern[] = [
  { name: 'GitHub token', pattern: /\b(?:gh[pousr])_[A-Za-z0-9]{20,}/g }, // classic and OAuth
  { name: 'GitHub fine-grained PAT', pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}/g },
  { name: 'Anthropic API key', pattern: /\bsk-ant-[A-Za-z0-9_-]{16,}/g },
  { name: 'Azure DevOps PAT (52 characters)', pattern: /\b[a-z2-7]{52}\b/g },
  { name: 'Azure DevOps PAT (84 characters)', pattern: /\b[A-Za-z0-9]{84}\b/g },
  { name: 'JWT', pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
  { name: 'private key block', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g },
  { name: 'Authorization header value', pattern: /\b(?:Bearer|Basic) [A-Za-z0-9._~+/=-]{12,}/gi },
];

/** Property names whose string values are never logged, whatever they contain. */
const SECRET_KEY =
  /token|secret|passw(?:or)?d|api[-_]?key|authorization|cookie|credential|private[-_]?key|bearer/i;

const MAX_DEPTH = 12;

/** Replace every token-shaped substring with `[secret]`. */
export function redactString(text: string): string {
  let out = text;
  for (const { pattern } of TOKEN_PATTERNS) out = out.replace(pattern, REDACTED);
  return out;
}

/**
 * A deep copy of `value` that is safe to serialize: `Secret`s, strings under secret-shaped
 * keys (at any depth below the key) and token-shaped strings become `[secret]`. Numbers and
 * booleans survive, so `{ tokenUsage: { input: 100 } }` keeps its counts. Handles cycles and Errors; the input is
 * never modified.
 */
export function redactSecrets(value: unknown): unknown {
  return walk(value, new WeakSet(), 0, false);
}

function walk(value: unknown, seen: WeakSet<object>, depth: number, inSecret: boolean): unknown {
  if (typeof value === 'string') return inSecret ? REDACTED : redactString(value);
  if (value === null || typeof value !== 'object') {
    return typeof value === 'function' || typeof value === 'symbol' ? undefined : value;
  }
  if (isSecret(value)) return REDACTED;
  if (value instanceof Date) return value.toISOString();
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return '[binary]';
  if (seen.has(value)) return '[circular]';
  if (depth >= MAX_DEPTH) return '[truncated]';
  seen.add(value);
  try {
    if (Array.isArray(value)) return value.map((item) => walk(item, seen, depth + 1, inSecret));
    if (value instanceof Set) return [...value].map((item) => walk(item, seen, depth + 1, inSecret));
    const entries: [string, unknown][] =
      value instanceof Map
        ? [...value].map(([k, v]) => [String(k), v])
        : value instanceof Error
          ? [['name', value.name], ['message', value.message], ['stack', value.stack], ...Object.entries(value)]
          : Object.entries(value);
    const out: Record<string, unknown> = {};
    for (const [key, item] of entries) {
      out[key] = walk(item, seen, depth + 1, inSecret || SECRET_KEY.test(key));
    }
    return out;
  } finally {
    seen.delete(value);
  }
}
