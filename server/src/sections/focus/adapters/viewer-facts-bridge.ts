import type { FactDefinition, FactProvider, PrKey, Principal } from '@prdash/contracts';
import { EXTENSION_CONTRACT_VERSION } from '@prdash/contracts';
import { FACT_CATALOGUE } from '../../criteria/index.js';
import { queueFacts } from '../../ranking/index.js';
import type { FocusCandidate } from '../domain/candidates.js';

// The Focus fact bridge (F03 T046, D27). Declared scaffolding, owned by `focus`, in the same way as the queue's own bridge: the criteria
// that decide Focus's reasons (`view.focus.*`) read viewer facts that no section provides yet, but the queue already holds an answer for
// each, so this fills them from the candidate the queue gave Focus. It is retired fact by fact: when a section ships a real provider for a
// fact, that id leaves `FOCUS_BRIDGE_FACTS` in the same change (one owner per fact), and the parity test below keeps the answer the same.
//
// What it must not claim: the facts `facts.readiness` fills (`readiness.*`, `checks.*`, `approvals.*`, `workItem.linked`; F05 T007) and
// `approvals.viewerApprovalStale`, `ownership.viewerOwns` and `wait.vsSla`, which nobody fills yet and so read `unknown`: a reason that
// needs one is not met, never guessed (the owner's ruling on D27).

/** The ids this bridge fills, each from the queue's record of the PR. Nothing else. */
export const FOCUS_BRIDGE_FACTS = [
  'reviewers.viewerRequested', 'author.isViewer', 'ai.raised', 'threads.waitingOnViewer', 'mentions.unansweredOfViewer',
] as const;

export interface FocusFactBridge {
  /** The provider to register with the criteria engine Focus reads. */
  provider: FactProvider;
  /** Wraps the port Focus lists from: every list it returns is what the provider answers from, until the next list. */
  tracking<T extends { list(who: Principal): Promise<readonly FocusCandidate[]> }>(candidates: T): T;
}

export function createFocusFactBridge(): FocusFactBridge {
  const wanted = new Set<string>(FOCUS_BRIDGE_FACTS);
  const facts: FactDefinition[] = FACT_CATALOGUE.filter((f) => wanted.has(f.id));
  // The latest list, by PR. A PR that is not in it (a preview, the explainer on a PR the queue does not hold) fills nothing: unknown.
  let known = new Map<string, FocusCandidate>();
  const provider: FactProvider = {
    id: 'focus.viewer-facts-bridge',
    contract: 'fact-provider',
    contractVersion: EXTENSION_CONTRACT_VERSION,
    facts,
    provide: (pr: PrKey, _who, into) => {
      const record = known.get(pr);
      if (record === undefined) return Promise.resolve();
      const all = queueFacts(record);
      for (const id of FOCUS_BRIDGE_FACTS) {
        const v = all.get(id);
        if (v !== undefined && v !== 'unknown') into.set(id, v as never);
      }
      return Promise.resolve();
    },
  } as FactProvider;
  return {
    provider,
    tracking: (candidates) => ({
      ...candidates,
      list: async (who: Principal) => {
        const list = await candidates.list(who);
        known = new Map(list.map((r) => [r.prKey, r]));
        return list;
      },
    }),
  };
}
