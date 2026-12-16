// Preloaded into a Node process with `--import` (e2e/service/standalone.spec.ts): records every outbound connection the
// process asks for, as one JSON line `{host, port, path}` appended to the file named by PRDASH_NET_LOG. The test then
// checks the list against the destinations the app is allowed to use (ADR-0021). It records at net.Socket#connect,
// which every http, https, tls and fetch connection goes through; it changes nothing about the connection itself.
import { appendFileSync } from 'node:fs';
import net from 'node:net';

const log = process.env.PRDASH_NET_LOG;
const original = net.Socket.prototype.connect;

function destination(args) {
  // net.connect() hands Socket#connect its arguments already normalized: an array whose first item is the options.
  const [first, second] = Array.isArray(args[0]) ? args[0] : args;
  if (first !== null && typeof first === 'object' && !Array.isArray(first)) return { host: first.host ?? 'localhost', port: first.port ?? null, path: first.path ?? null };
  if (typeof first === 'number' || (typeof first === 'string' && /^\d+$/.test(first))) return { host: typeof second === 'string' ? second : 'localhost', port: Number(first), path: null };
  return { host: null, port: null, path: String(first) };
}

if (log) {
  net.Socket.prototype.connect = function connect(...args) {
    try {
      appendFileSync(log, `${JSON.stringify(destination(args))}\n`);
    } catch {
      // Recording must never change what the app does.
    }
    return original.apply(this, args);
  };
}
