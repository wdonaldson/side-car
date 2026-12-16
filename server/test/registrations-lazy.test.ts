import { describe, expect, it, vi } from 'vitest';

// The mock engine is a development and test tool: a normal start must never load it (ADR-0022).
const loaded = vi.hoisted(() => vi.fn());
vi.mock('@prdash/mock-engine', async (importOriginal) => {
  loaded();
  return importOriginal();
});

describe('registrations load the mock engine lazily', () => {
  it('never imports it unless PRDASH_ENGINE=mock', async () => {
    const { createRegistrations } = await import('../src/registrations.js');
    expect(loaded).not.toHaveBeenCalled();

    const none = await createRegistrations({});
    expect(none.engines.list()).toEqual([]);
    expect(loaded).not.toHaveBeenCalled();

    const mock = await createRegistrations({ PRDASH_ENGINE: 'mock' });
    expect(mock.engines.list().map((e) => e.id)).toEqual(['mock']);
    expect(loaded).toHaveBeenCalledTimes(1);
  });
});
