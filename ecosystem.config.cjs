/* eslint-disable no-undef, @typescript-eslint/no-require-imports -- a CommonJS file: PM2 loads it with require() */
'use strict';

// PM2 apps for PR Review Dash (ADR-0008, ADR-0020). Only `prdash start` (server/src/bin/prdash.ts) hands this file to
// PM2, through the pinned local `pm2` package. Two apps, fork mode, one instance each. The app writes its own
// rotated logs (pino-roll, `<data dir>/logs`), so PM2's `out_file` is off and `error_file` only catches a crash
// before the logger starts.
const { existsSync } = require('node:fs');
const { join } = require('node:path');
const { homedir } = require('node:os');

const root = __dirname;
const dataDir = process.env.PRDASH_HOME && process.env.PRDASH_HOME !== '' ? process.env.PRDASH_HOME : join(homedir(), '.review-queue');
const nowhere = process.platform === 'win32' ? 'NUL' : '/dev/null';
// A release (`npm run release`) holds compiled JavaScript beside this file and runs with plain node; a checkout holds
// TypeScript, which tsx runs (a dev dependency of the repo).
const compiled = existsSync(join(root, 'server', 'src', 'bin', 'service.js'));
const ext = compiled ? 'js' : 'ts';

/** Settings both apps share: restart on a crash with growing delays, and give up the backoff once it ran steadily. */
const common = {
  cwd: root,
  interpreter: 'node',
  ...(compiled ? {} : { node_args: ['--import', 'tsx'] }),
  exec_mode: 'fork',
  instances: 1,
  autorestart: true,
  watch: false,
  exp_backoff_restart_delay: 200,
  min_uptime: 5000,
  max_restarts: 50,
  out_file: nowhere,
  time: false,
  // A second instance on the same data dir exits with 75 (ADR-0009), and a build that cannot open the database (it is
  // newer, or needs `prdash upgrade`) exits with 78 (ADR-0020): stop it with its message in the log, do not restart it in a loop.
  stop_exit_codes: [75, 78],
};

module.exports = {
  apps: [
    {
      ...common,
      name: 'prdash-service',
      script: join('server', 'src', 'bin', `service.${ext}`),
      max_memory_restart: '300M',
      kill_timeout: 5000,
      error_file: join(dataDir, 'logs', 'pm2-prdash-service-error.log'),
    },
    {
      ...common,
      name: 'prdash-worker',
      script: join('server', 'src', 'bin', `worker.${ext}`),
      max_memory_restart: '600M',
      // A running agent review gets time to stop and be recorded before PM2 sends SIGKILL (ADR-0008).
      kill_timeout: 20000,
      error_file: join(dataDir, 'logs', 'pm2-prdash-worker-error.log'),
    },
  ],
};
