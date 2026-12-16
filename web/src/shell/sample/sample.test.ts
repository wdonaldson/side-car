import { describe, expect, it } from 'vitest';
import { QUEUE_500_PRS } from './sample.js';

describe('QUEUE_500_PRS', () => {
  it('is 500 pull requests with unique ids, as the render budget states', () => {
    expect(QUEUE_500_PRS).toHaveLength(500);
    expect(new Set(QUEUE_500_PRS.map((p) => p.id)).size).toBe(500);
  });
});
