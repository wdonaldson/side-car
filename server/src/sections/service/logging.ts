import { createLoggerFactory, type LogLevel, type LoggerFactory } from '@prdash/core';
import roll from 'pino-roll';
import { join } from 'node:path';
import { logsDir } from './data-dir.js';

/** Rotation: a new file each day, or at 10 MB; seven files kept per process. PM2's own `out_file` is off (ADR-0008). */
export const LOG_ROTATION = { frequency: 'daily', size: '10m', keep: 7 } as const;

export interface RotatingLogs {
  factory: LoggerFactory;
  /** Flushes and closes the file. */
  close(): Promise<void>;
}

/** The app's own rotated log files, `<dataDir>/logs/<name>.<date>.<n>.log` (ADR-0017, pino-roll). */
export async function createRotatingLogs(opts: { dataDir: string; name: string; level?: LogLevel; size?: string; keep?: number }): Promise<RotatingLogs> {
  const stream = await roll({
    file: join(logsDir(opts.dataDir), opts.name),
    frequency: LOG_ROTATION.frequency,
    size: opts.size ?? LOG_ROTATION.size,
    mkdir: true,
    limit: { count: opts.keep ?? LOG_ROTATION.keep },
  });
  return {
    factory: createLoggerFactory({ destination: { write: (line) => void stream.write(line) }, ...(opts.level ? { level: opts.level } : {}) }),
    close: () => new Promise<void>((resolve) => { stream.on('close', () => resolve()); stream.end(); }),
  };
}
