#!/usr/bin/env node
// `prdash` by name from a clone (ADR-0020): npm links this into node_modules/.bin, so `npx prdash status` works anywhere
// under the checkout. It runs the TypeScript launcher under tsx. An installed release has no tsx and no TypeScript: its
// package.json points `bin` at the bundled server/src/bin/prdash.js instead (server/src/sections/service/release.ts).
import { spawn } from 'node:child_process';
import { fileURLToPath, URL } from 'node:url';

const launcher = fileURLToPath(new URL('../src/bin/prdash.ts', import.meta.url));
const child = spawn(process.execPath, ['--import', 'tsx', launcher, ...process.argv.slice(2)], { stdio: 'inherit' });

// Ctrl-C and a kill reach the launcher, which owns the cleanup; this process only waits for it.
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('error', (err) => {
  process.stderr.write(`prdash: could not start the launcher: ${err.message}\n`);
  process.exit(1);
});
child.on('exit', (code, signal) => process.exit(code ?? (signal === null ? 1 : 128)));
