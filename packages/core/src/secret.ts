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

/** Token shapes the logger scrubs from any string. Keep in step with `check:secrets`. */
const TOKEN_PATTERNS: readonly RegExp[] = [
  /\b(?:gh[pousr])_[A-Za-z0-9]{20,}/g, // GitHub classic and OAuth tokens
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g, // GitHub fine-grained PAT
  /\bsk-ant-[A-Za-z0-9_-]{16,}/g, // Anthropic API keys
  /\b[a-z2-7]{52}\b/g, // Azure DevOps PAT, 52-character format
  /\b[A-Za-z0-9]{84}\b/g, // Azure DevOps PAT, newer 84-character format
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, // JWT
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, // key blocks
  /\b(?:Bearer|Basic) [A-Za-z0-9._~+/=-]{12,}/gi, // Authorization header values
];

/** Property names whose string values are never logged, whatever they contain. */
const SECRET_KEY =
  /token|secret|passw(?:or)?d|api[-_]?key|authorization|cookie|credential|private[-_]?key|bearer/i;

const MAX_DEPTH = 12;

/** Replace every token-shaped substring with `[secret]`. */
export function redactString(text: string): string {
  let out = text;
  for (const pattern of TOKEN_PATTERNS) out = out.replace(pattern, REDACTED);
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
