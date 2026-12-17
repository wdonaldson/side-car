/** Runs a synchronous database call and returns its result as a promise; a throw becomes a rejection, never an uncaught error. */
export const asPromise = <T>(fn: () => T): Promise<T> => {
  try {
    return Promise.resolve(fn());
  } catch (e) {
    return Promise.reject(e instanceof Error ? e : new Error(String(e)));
  }
};

/** The synchronous form of a store: every method that returns a promise returns its value instead. What a unit of work hands out. */
export type Sync<S> = { [K in keyof S]: S[K] extends (...args: infer A) => Promise<infer R> ? (...args: A) => R : S[K] };

/** The async port over a synchronous core: each call runs at once, and a throw becomes a rejection. */
export function promisified<S extends object>(core: Sync<S>): S {
  const out: Record<string, unknown> = {};
  for (const [name, fn] of Object.entries(core)) out[name] = (...args: unknown[]) => asPromise(() => (fn as (...a: unknown[]) => unknown)(...args));
  return out as S;
}
