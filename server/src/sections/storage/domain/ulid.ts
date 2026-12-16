import { randomFillSync } from 'node:crypto';
import type { Ulid } from '@prdash/contracts';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const RANDOM_BYTES = 10;

export interface UlidDeps {
  now: () => number;
  /** Random bytes; replaced in tests. */
  random?: (n: number) => Uint8Array;
}

/**
 * ULIDs for app rows (ADR-0010): 48 bits of time, 80 of randomness, Crockford base32, sortable by creation.
 * Within one millisecond the random part counts up, so ids from one process always sort in creation order.
 */
export function createUlids(deps: UlidDeps): () => Ulid {
  const random = deps.random ?? ((n: number) => randomFillSync(new Uint8Array(n)));
  let lastTime = -1;
  let lastRandom = new Uint8Array(RANDOM_BYTES);

  return () => {
    const time = Math.max(deps.now(), lastTime);
    if (time === lastTime) {
      lastRandom = lastRandom.slice();
      for (let i = RANDOM_BYTES - 1; i >= 0; i--) {
        const next = (lastRandom[i] ?? 0) + 1;
        lastRandom[i] = next & 0xff;
        if (next <= 0xff) break;
      }
    } else {
      lastTime = time;
      lastRandom = random(RANDOM_BYTES).slice();
    }
    let out = '';
    let t = time;
    for (let i = 0; i < 10; i++) {
      out = ALPHABET[t % 32] + out;
      t = Math.floor(t / 32);
    }
    let bits = 0;
    let acc = 0;
    for (const byte of lastRandom) {
      acc = (acc << 8) | byte;
      bits += 8;
      while (bits >= 5) {
        out += ALPHABET[(acc >> (bits - 5)) & 31];
        bits -= 5;
      }
      acc &= (1 << bits) - 1;
    }
    return out as Ulid;
  };
}
