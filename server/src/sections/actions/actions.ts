/**
 * The click-only write path (ADR-0012, ADR-0004, constitution IV). This is the only module that can reach
 * `ConnectorWrites`, and the only one that can make an `ActionContext`.
 *
 *   intent   a UI request for one click or key press → an action id (unguessable, single use, 60 s, bound to the
 *            session and to the exact kind and PR);
 *   redeem   an action id plus the session and the write asked for → an `ActionContext`, once;
 *   perform  a write through the connector, only with a context this module issued and has not seen used.
 *
 * Nothing here is exported from the section's index except the route handlers (handlers.ts), so no other code can
 * mint, redeem or build a context. Contexts live in module-private sets: a look-alike object, or a cast, is refused.
 */
import { randomBytes } from 'node:crypto';
import type {
  ActionContext, ActionKind, ActionOutcome, ActionRequest, ActionService, ActivityData, ActivityRecorder,
  ConnectorWrites, PrKey, Principal, Ulid,
} from '@prdash/contracts';
import type { ActionContextBrand } from '@prdash/contracts';

export type WritesResolver = (pr: PrKey) => ConnectorWrites | undefined;

export interface ActionsDeps {
  readonly writes: WritesResolver;
  readonly recorder: ActivityRecorder;
  readonly principal: Principal;
  readonly now?: () => number;
  /** How long an action id lives; default 60 s. */
  readonly ttlMs?: number;
}

export interface IntentInput {
  readonly kind: ActionKind;
  readonly pr: PrKey | string;
  readonly surface: string;
  readonly key?: string;
  readonly confirmationText?: string;
  readonly headSha?: string;
}

export type Refusal = 'unknown' | 'foreign' | 'used' | 'expired' | 'mismatch';

export class IntentRefused extends Error {
  constructor(readonly code: 'confirmation-required' | 'too-many-pending', message: string) {
    super(message);
    this.name = 'IntentRefused';
  }
}

export interface Actions {
  readonly service: ActionService;
  mintIntent(session: string, input: IntentInput): { actionId: string; expiresAt: number };
  redeem(actionId: string | undefined, session: string, want: { kind: ActionKind; pr: PrKey | string }): { ok: true; ctx: ActionContext } | { ok: false; reason: Refusal };
  act(actionId: string | undefined, session: string, req: ActionRequest): Promise<{ ok: true; outcome: ActionOutcome } | { ok: false; reason: Refusal }>;
}

/** Kinds that must carry the confirmation the user was shown (ADR-0012). */
const NEEDS_CONFIRMATION: ReadonlySet<ActionKind> = new Set(['vote', 'merge', 'auto-merge', 'reviewers']);
const MAX_PENDING_PER_SESSION = 200;
export const MAX_BATCH_APPROVALS = 5;

// Contexts this module issued, and those it has seen used. Module-private: the only way into `issued` is `issue`.
const issued = new WeakSet<object>();
const spent = new WeakSet<object>();
/** The one value of the brand type. It has no type-level counterpart outside `actions`. */
const BRAND = Symbol('action-context') as unknown as ActionContextBrand;

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** A ULID: 48 bits of time then 80 random bits, so an id cannot be guessed. */
function newUlid(now: number): Ulid {
  let time = '';
  for (let t = now, i = 0; i < 10; i++, t = Math.floor(t / 32)) time = CROCKFORD[t % 32] + time;
  let rand = BigInt(`0x${randomBytes(10).toString('hex')}`);
  let tail = '';
  for (let i = 0; i < 16; i++, rand >>= 5n) tail = CROCKFORD[Number(rand & 31n)] + tail;
  return (time + tail) as Ulid;
}

interface Intent {
  readonly id: string;
  readonly session: string;
  readonly kind: ActionKind;
  readonly pr: string;
  readonly input: IntentInput;
  readonly mintedAt: number;
  readonly expiresAt: number;
  used: boolean;
}

export function createActions(deps: ActionsDeps): Actions {
  const now = deps.now ?? Date.now;
  const ttl = deps.ttlMs ?? 60_000;
  const intents = new Map<string, Intent>();

  const prune = (): void => {
    for (const [id, i] of intents) if (now() > i.expiresAt + ttl) intents.delete(id);
  };

  const issue = (intent: Intent): ActionContext => {
    const { input } = intent;
    const ctx = Object.freeze<ActionContext>({
      actionId: intent.id as Ulid,
      principal: deps.principal,
      surface: input.surface,
      ...(input.key === undefined ? {} : { key: input.key }),
      ...(input.confirmationText === undefined ? {} : { confirmedAt: intent.mintedAt, confirmationText: input.confirmationText }),
      ...(input.headSha === undefined ? {} : { headSha: input.headSha }),
      __brand: BRAND as ActionContextBrand,
    });
    issued.add(ctx);
    return ctx;
  };

  const record = async (ctx: ActionContext, kind: ActionKind, result: 'succeeded' | 'failed'): Promise<void> => {
    const data: ActivityData = {
      kind: 'post',
      actionId: ctx.actionId,
      actionKind: kind,
      surface: ctx.surface,
      ...(ctx.key === undefined ? {} : { key: ctx.key }),
      ...(ctx.confirmationText === undefined ? {} : { confirmation: ctx.confirmationText }),
      result,
    };
    try {
      await deps.recorder.record(ctx.principal, data);
    } catch {
      // The post already happened; a failing log must not turn it into a second attempt.
    }
  };

  async function execute(ctx: ActionContext, req: ActionRequest): Promise<ActionOutcome> {
    if (NEEDS_CONFIRMATION.has(req.kind) && (ctx.confirmedAt === undefined || (ctx.confirmationText ?? '') === '')) {
      return { kind: 'refused', reason: `${req.kind} needs the confirmation the user was shown` };
    }
    const writes = deps.writes(req.prKey);
    if (writes === undefined) return { kind: 'failed', error: 'no connector for this source', retryable: false };
    const p = req.params;
    const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

    let call: (() => Promise<unknown>) | undefined;
    switch (req.kind) {
      case 'comment': {
        const body = str(p['body']);
        if (body === undefined) return { kind: 'refused', reason: 'a comment needs a body' };
        call = () => writes.comment(ctx, req.prKey, body);
        break;
      }
      case 'vote': {
        const vote = str(p['vote']);
        if (vote === undefined) return { kind: 'refused', reason: 'a vote needs its value' };
        const body = str(p['body']);
        call = () => writes.vote(ctx, req.prKey, vote, body);
        break;
      }
      case 'merge':
        call = () => writes.merge(ctx, req.prKey, str(p['method']) ?? 'squash');
        break;
      case 'close':
        call = () => writes.close(ctx, req.prKey);
        break;
      default:
        return { kind: 'refused', reason: `${req.kind} has no handler yet` };
    }
    try {
      const result = await call();
      await record(ctx, req.kind, 'succeeded');
      return { kind: 'succeeded', platformRef: (result as { platformRef?: string } | undefined)?.platformRef ?? `${req.kind}:${req.prKey}` };
    } catch (error) {
      await record(ctx, req.kind, 'failed');
      return { kind: 'failed', error: error instanceof Error ? error.message : String(error), retryable: false };
    }
  }

  const check = (ctx: ActionContext | undefined | null): ActionOutcome | undefined => {
    if (ctx === undefined || ctx === null || typeof ctx !== 'object' || !issued.has(ctx)) {
      return { kind: 'refused', reason: 'this write has no action context, or one that was not issued by the actions section' };
    }
    if (spent.has(ctx)) return { kind: 'refused', reason: 'this action context was already used' };
    spent.add(ctx);
    return undefined;
  };

  const service: ActionService = {
    async perform(ctx, req) {
      return check(ctx) ?? (await execute(ctx, req));
    },
    async performBatch(ctx, reqs) {
      const refused = check(ctx);
      if (refused !== undefined) return reqs.map(() => refused);
      const out: ActionOutcome[] = [];
      let approvals = 0;
      for (const req of reqs) {
        if (req.kind === 'vote' && req.params['vote'] === 'approve' && ++approvals > MAX_BATCH_APPROVALS) {
          out.push({ kind: 'refused', reason: `at most ${MAX_BATCH_APPROVALS} approvals per batch` });
          continue;
        }
        out.push(await execute(ctx, req));
      }
      return out;
    },
  };

  function mintIntent(session: string, input: IntentInput): { actionId: string; expiresAt: number } {
    prune();
    if (NEEDS_CONFIRMATION.has(input.kind) && (input.confirmationText ?? '') === '') {
      throw new IntentRefused('confirmation-required', `a ${input.kind} needs the confirmation text the user was shown`);
    }
    let pending = 0;
    for (const i of intents.values()) if (i.session === session && !i.used && now() <= i.expiresAt) pending++;
    if (pending >= MAX_PENDING_PER_SESSION) throw new IntentRefused('too-many-pending', 'too many open action ids for this session');
    const mintedAt = now();
    const id = newUlid(mintedAt);
    intents.set(id, { id, session, kind: input.kind, pr: input.pr, input, mintedAt, expiresAt: mintedAt + ttl, used: false });
    return { actionId: id, expiresAt: mintedAt + ttl };
  }

  function redeem(actionId: string | undefined, session: string, want: { kind: ActionKind; pr: PrKey | string }) {
    const intent = actionId === undefined ? undefined : intents.get(actionId);
    if (intent === undefined) return { ok: false, reason: 'unknown' } as const;
    if (intent.session !== session) return { ok: false, reason: 'foreign' } as const;
    if (intent.used) return { ok: false, reason: 'used' } as const;
    if (now() > intent.expiresAt) return { ok: false, reason: 'expired' } as const;
    if (intent.kind !== want.kind || intent.pr !== want.pr) return { ok: false, reason: 'mismatch' } as const;
    intent.used = true;
    return { ok: true, ctx: issue(intent) } as const;
  }

  return {
    service,
    mintIntent,
    redeem,
    async act(actionId, session, req) {
      const r = redeem(actionId, session, { kind: req.kind, pr: req.prKey });
      if (!r.ok) return r;
      return { ok: true, outcome: await service.perform(r.ctx, req) };
    },
  };
}
