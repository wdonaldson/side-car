declare module 'pino-roll' {
  export interface RollOptions {
    file: string;
    frequency?: 'daily' | 'hourly' | number | string;
    size?: number | string;
    mkdir?: boolean;
    limit?: { count?: number; removeOtherLogFiles?: boolean };
    extension?: string;
  }
  /** A SonicBoom stream: `write(line)` and `end()`. */
  export interface RollStream {
    write(line: string): boolean;
    end(): void;
    flushSync(): void;
    on(event: 'finish' | 'close' | 'error', fn: (...args: unknown[]) => void): this;
  }
  const build: (options: RollOptions) => Promise<RollStream>;
  export default build;
}
