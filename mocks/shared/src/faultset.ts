/** What every mock fault carries, whatever its kind. */
export interface FaultScope {
  /** Apply to this many requests, then stop. Default: until cleared. */
  times?: number;
  /** Only requests whose path (as sent) starts with this. */
  pathPrefix?: string;
}

/** The faults active on a mock server. Each mock defines its own fault kinds and header syntax. */
export class FaultSet<F extends FaultScope> {
  readonly #faults: F[] = [];

  constructor(initial: readonly F[] = []) {
    for (const f of initial) this.add(f);
  }

  add(fault: F): void {
    this.#faults.push({ ...fault });
  }

  clear(): void {
    this.#faults.length = 0;
  }

  list(): readonly F[] {
    return this.#faults.map((f) => ({ ...f }));
  }

  /**
   * The faults that apply to this request. Spends one use of each fault that has `times`. With `accept`, faults
   * it rejects are neither returned nor spent (a fault set that serves several kinds of request).
   */
  take(path: string, accept: (fault: F) => boolean = () => true): F[] {
    const hit: F[] = [];
    for (const f of [...this.#faults]) {
      if (!accept(f)) continue;
      if (f.pathPrefix !== undefined && !path.startsWith(f.pathPrefix)) continue;
      hit.push(f);
      if (f.times !== undefined && --f.times <= 0) this.#faults.splice(this.#faults.indexOf(f), 1);
    }
    return hit;
  }
}
