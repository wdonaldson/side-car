import type { FastifyInstance } from 'fastify';
import { ScenarioError } from './scenario-error.js';
import type { RequestLog } from './requests.js';
import type { WriteLog } from './writes.js';

/**
 * The `/__mock/*` endpoints every mock serves, for tests and for a dev session. They are not part of any platform's
 * API: no credentials, no faults, no rate limit, and loopback only like the rest.
 *
 * - `GET /__mock/writes` lists every write received; `DELETE` clears it.
 * - `GET /__mock/requests` lists every request received, reads included (method, path, query, status, latency, auth kind,
 *   never a credential); `DELETE` clears it. `/__mock/*` itself is not logged.
 * - `GET /__mock/scenario` names the scenario and lists the others; `POST {"name": "empty-org"}` switches to one
 *   (state, faults and both logs start over), `POST {"scenario": {...}}` loads one you send.
 * - `GET /__mock/faults` lists the active faults; `POST {"faults": ["latency:250", {"kind": "server-error"}]}` adds some;
 *   `DELETE` clears them.
 */
export interface ControlHooks {
  mock: string;
  writeLog: WriteLog;
  requestLog: RequestLog;
  scenario: {
    current(): string;
    names(): string[];
    /** Rebuilds the world from a named or inline scenario. Throws `ScenarioError` when it does not validate. */
    switchTo(input: { name: string } | { scenario: unknown }): Promise<void>;
  };
  faults: {
    list(): readonly unknown[];
    /** One fault from its header form (`latency:250`) or as an object. Throws on anything unknown. */
    add(raw: unknown): void;
    clear(): void;
  };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function registerControl(app: FastifyInstance, hooks: ControlHooks): void {
  app.get('/__mock/health', () => ({ ok: true, mock: hooks.mock, scenario: hooks.scenario.current() }));

  app.get('/__mock/writes', () => {
    const writes = hooks.writeLog.list();
    return { count: writes.length, applied: writes.filter((w) => w.status < 300).length, writes };
  });
  app.delete('/__mock/writes', (_req, reply) => {
    hooks.writeLog.clear();
    return reply.code(204).send();
  });

  app.get('/__mock/requests', () => {
    const requests = hooks.requestLog.list();
    return { count: requests.length, requests };
  });
  app.delete('/__mock/requests', (_req, reply) => {
    hooks.requestLog.clear();
    return reply.code(204).send();
  });

  app.get('/__mock/scenario', () => ({ name: hooks.scenario.current(), available: hooks.scenario.names() }));
  app.post('/__mock/scenario', async (req, reply) => {
    const body: unknown = req.body;
    if (!isObject(body)) return reply.code(400).send({ message: 'Send {"name": "<scenario>"} or {"scenario": {...}}.' });
    try {
      if (typeof body['name'] === 'string') {
        if (!hooks.scenario.names().includes(body['name'])) {
          return reply.code(404).send({ message: `Unknown scenario "${body['name']}".`, available: hooks.scenario.names() });
        }
        await hooks.scenario.switchTo({ name: body['name'] });
      } else if ('scenario' in body) {
        await hooks.scenario.switchTo({ scenario: body['scenario'] });
      } else {
        return reply.code(400).send({ message: 'Send {"name": "<scenario>"} or {"scenario": {...}}.' });
      }
    } catch (e) {
      if (e instanceof ScenarioError) return reply.code(400).send({ message: e.message, problems: e.problems });
      throw e;
    }
    return { name: hooks.scenario.current() };
  });

  app.get('/__mock/faults', () => ({ faults: hooks.faults.list() }));
  app.post('/__mock/faults', (req, reply) => {
    const body: unknown = req.body;
    const raw = isObject(body) && Array.isArray(body['faults']) ? body['faults'] : undefined;
    if (!raw) return reply.code(400).send({ message: 'Send {"faults": ["server-error:503", {"kind": "latency", "ms": 250}]}.' });
    try {
      for (const f of raw) hooks.faults.add(f);
    } catch (e) {
      return reply.code(400).send({ message: e instanceof Error ? e.message : String(e) });
    }
    return { faults: hooks.faults.list() };
  });
  app.delete('/__mock/faults', (_req, reply) => {
    hooks.faults.clear();
    return reply.code(204).send();
  });
}
