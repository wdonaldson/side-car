import type { ChangedPath, PrKey } from '@prdash/contracts';
import type { BlobKind } from './blob-plan.js';

// What the blob reader hands the content check (F17 T013, T014). Plain data: the check reads it and fetches nothing itself.

export type BlobUnknown = 'budget' | 'rate-limited' | 'failed' | 'too-large' | 'too-many' | 'binary';
export type Blob =
  | { state: 'text'; text: string }
  | { state: 'absent' }
  | { state: 'skipped' }
  | { state: 'unknown'; reason: BlobUnknown };

export interface BlobFile {
  path: string;
  kind: BlobKind;
  status: ChangedPath['status'];
  head: Blob;
  base: Blob;
}

export interface PrBlobs {
  prKey: PrKey;
  headSha: string;
  /** Every blob that was wanted was read (or is known absent). False when any is `unknown`. */
  complete: boolean;
  /** Why the read stopped early, when it did. */
  stopped?: 'budget' | 'rate-limited' | 'failed';
  files: BlobFile[];
}

