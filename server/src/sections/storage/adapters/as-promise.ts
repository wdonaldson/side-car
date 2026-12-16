/** Runs a synchronous database call and returns its result as a promise; a throw becomes a rejection, never an uncaught error. */
export const asPromise = <T>(fn: () => T): Promise<T> => {
  try {
    return Promise.resolve(fn());
  } catch (e) {
    return Promise.reject(e instanceof Error ? e : new Error(String(e)));
  }
};
