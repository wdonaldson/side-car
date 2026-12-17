import type { ConnectorReads, SourceIdentityStore, SourceRef } from '@prdash/contracts';
import type { Logger } from '@prdash/core';
import type { CredentialsService } from '../../credentials/index.js';
import { groupRow, identityRow } from '../domain/source-identity.js';

/** The teams a credential belongs to change slowly and cost a call per team, so they are listed this often; the identity, which is cheap, every cycle. */
export const GROUPS_REFRESH_MS = 60 * 60_000;

/** Source ids of the platforms that say when a token ends, so no date means none (GitHub: `gh:`). Azure DevOps (`ado:`) never says. */
const REPORTS_EXPIRY = ['gh:'];

export interface IdentityCaptureDeps {
  stores: { identities: SourceIdentityStore };
  now: () => number;
  log?: Logger;
  /**
   * The credential the source uses, to record the date the platform says its token ends (F12 T036, AC-F12-4.2), so the expiry warning
   * follows the platform without waiting for a Test. Absent: nothing is recorded.
   */
  credentials?: Pick<CredentialsService, 'find' | 'status' | 'recordStatus'>;
}

export interface CaptureResult {
  /** `failed`: the platform could not be asked, and the earlier identity is kept. */
  identity: 'recorded' | 'failed';
  /** `kept`: listed recently; `unreadable`: the credential cannot read groups, so none are stored; `skipped`: the identity was not read. */
  groups: 'recorded' | 'kept' | 'unreadable' | 'failed' | 'skipped';
}

export interface IdentityCapture {
  /** Records who the credential is and the groups it belongs to. It never throws: a failure keeps what was known and is logged. */
  run(source: SourceRef, reads: ConnectorReads): Promise<CaptureResult>;
}

const silent: Logger = {
  trace: () => undefined, debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined, fatal: () => undefined,
  child: () => silent,
};

/**
 * Identity capture (F01 T027, plan D6, AC-F01-6.1): each cycle sync stores what the connector says about the credential in
 * `source_identity`, and the teams and groups it belongs to in `source_group`. `directory` reads both through this section's
 * `index.ts` and builds accounts, "me" and teams from them; sync never calls `directory`.
 */
export function createIdentityCapture(deps: IdentityCaptureDeps): IdentityCapture {
  const log = deps.log ?? silent;
  const groupsAt = new Map<string, number>();
  const codeOf = (e: unknown): string => (typeof e === 'object' && e !== null && 'code' in e && typeof (e as { code: unknown }).code === 'string' ? (e as { code: string }).code : 'unknown');

  /**
   * Keeps the credential's expiry in step with what the platform says (F12 T036). A date the platform gives is recorded when it
   * differs. On a platform that reports expiry (GitHub), a good identity read with no date means the token does not expire, so a date
   * kept from an earlier token is cleared: the user replaced the token in the same file. Azure DevOps never reports one, so its
   * absence says nothing and the date the user recorded stands. A failure is logged and never stops the cycle.
   */
  const noteExpiry = async (sourceId: string, expiresAt: number | undefined): Promise<void> => {
    if (deps.credentials === undefined) return;
    if (expiresAt === undefined && !REPORTS_EXPIRY.some((prefix) => sourceId.startsWith(prefix))) return;
    try {
      const credential = await deps.credentials.find(sourceId, 'api');
      if (credential === undefined) return;
      const kept = (await deps.credentials.status(credential.id))?.expiresAt ?? undefined;
      if (kept === expiresAt) return;
      await deps.credentials.recordStatus(credential.id, { expiresAt: expiresAt ?? null });
    } catch (e) {
      log.warn('identity.expiry-failed', { sourceId, code: codeOf(e) });
    }
  };

  return {
    async run(source, reads) {
      const { sourceId } = source;
      let identity;
      try {
        identity = await reads.getIdentity();
      } catch (e) {
        log.warn('identity.read-failed', { sourceId, code: codeOf(e) });
        return { identity: 'failed', groups: 'skipped' };
      }
      await deps.stores.identities.put(identityRow(sourceId, identity, deps.now()));
      await noteExpiry(sourceId, identity.tokenExpiresAt);

      if (identity.groupsReadable === false) {
        await deps.stores.identities.replaceGroups(sourceId, []);
        groupsAt.delete(sourceId);
        return { identity: 'recorded', groups: 'unreadable' };
      }
      const last = groupsAt.get(sourceId);
      if (last !== undefined && deps.now() - last < GROUPS_REFRESH_MS) return { identity: 'recorded', groups: 'kept' };
      try {
        const at = deps.now();
        const rows = [];
        for await (const team of reads.listTeams(source.baseUrl)) rows.push(groupRow(sourceId, team, at));
        await deps.stores.identities.replaceGroups(sourceId, rows);
        groupsAt.set(sourceId, at);
        return { identity: 'recorded', groups: 'recorded' };
      } catch (e) {
        log.warn('identity.groups-failed', { sourceId, code: codeOf(e) });
        return { identity: 'recorded', groups: 'failed' };
      }
    },
  };
}
