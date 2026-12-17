import { describe, expect, it } from 'vitest';
import { main, resolveSection } from '../test-section.js';

// `npm run test:section -- <section>` (F00 T080, AC-F00-8.1): the name lookup against the Vitest projects sections.json generates.

const projects = ['core', 'contracts', 'ranking', 'storage', 'sync', 'service'];

describe('resolveSection', () => {
  it('finds a section that has tests', () => {
    expect(resolveSection('ranking', projects)).toEqual({ project: 'ranking' });
    expect(resolveSection('core', projects)).toEqual({ project: 'core' });
  });

  it('lists the sections when the name is unknown, and suggests a close one', () => {
    const got = resolveSection('rank', projects);
    expect(got).toMatchObject({ error: expect.stringContaining('No section "rank" has tests.') });
    expect((got as { error: string }).error).toContain('Did you mean ranking?');
    expect((got as { error: string }).error).toContain('Sections with tests: core, contracts, ranking, storage, sync, service.');
    expect((resolveSection('nowhere', projects) as { error: string }).error).not.toContain('Did you mean');
  });

  it('says how to use it when there is no name', () => {
    expect(resolveSection(undefined, projects)).toMatchObject({ error: expect.stringContaining('Usage: npm run test:section -- <section>') });
    expect(resolveSection('', projects)).toMatchObject({ error: expect.stringContaining('Usage:') });
  });
});

describe('test:section', () => {
  it('refuses an unknown name with exit code 2 and runs nothing', () => {
    expect(main(['nowhere'])).toBe(2);
    expect(main([])).toBe(2);
  });
});
