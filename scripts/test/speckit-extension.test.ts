import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Our spec-kit extension is `github-loop`, not `github` (#218): the spec-kit catalog has an unrelated `github` extension, and
// `specify extension update` replaces an installed extension that shares its id with a catalog one. `specify extension update`
// skips an extension whose source is local and whose id the catalog does not have. These tests pin each part of that.

const repo = fileURLToPath(new URL('../../', import.meta.url));
const read = (path: string): string => readFileSync(join(repo, path), 'utf8');
const ID = 'github-loop';

describe('the spec-kit github-loop extension (#218)', () => {
  it('declares the id github-loop, with every command in that namespace and the old names as aliases', () => {
    const manifest = read(`extensions/${ID}/extension.yml`);
    expect(manifest).toMatch(/^ {2}id: github-loop$/m);
    expect([...manifest.matchAll(/^ {4}- name: (\S+)$/gm)].map((m) => m[1])).toEqual(['speckit.github-loop.pull', 'speckit.github-loop.sync']);
    expect(manifest).toContain('aliases: [speckit.github.pull]');
    expect(manifest).toContain('aliases: [speckit.github.sync]');
    expect([...manifest.matchAll(/^ {4}command: (\S+)$/gm)].every((m) => m[1] === 'speckit.github-loop.sync')).toBe(true);
  });

  it('is installed from local source under that id, and nothing is installed as `github`', () => {
    const registry = JSON.parse(read('.specify/extensions/.registry')) as { extensions: Record<string, { source: unknown }> };
    expect(Object.keys(registry.extensions)).toContain(ID);
    expect(Object.keys(registry.extensions)).not.toContain('github');
    expect(registry.extensions[ID]?.source).toBe('local'); // not `{ kind: 'catalog' }`: update has no catalog entry to move it to
    expect(existsSync(join(repo, '.specify/extensions/github'))).toBe(false);
    expect(read(`.specify/extensions/${ID}/extension.yml`)).toBe(read(`extensions/${ID}/extension.yml`));
  });

  it('hooks the extension by its new id and command, so the loop still runs after tasks, implement and converge', () => {
    const hooks = read('.specify/extensions.yml');
    expect(hooks).not.toMatch(/extension: github$/m);
    expect(hooks.match(/extension: github-loop$/gm)).toHaveLength(3);
    expect(hooks).not.toContain('speckit.github.sync');
    expect(hooks.match(/command: speckit\.github-loop\.sync$/gm)).toHaveLength(3);
  });

  it('keeps /speckit-github-pull and /speckit-github-sync working, as real files a Windows checkout can read', () => {
    for (const name of ['speckit-github-pull', 'speckit-github-sync', 'speckit-github-loop-pull', 'speckit-github-loop-sync']) {
      const file = join(repo, '.claude/skills', name, 'SKILL.md');
      expect(lstatSync(file).isSymbolicLink(), name).toBe(false);
      expect(readFileSync(file, 'utf8'), name).toContain(`name: ${name}`);
    }
  });

  it('points no command or script at the old install folder', () => {
    for (const dir of [`extensions/${ID}/commands`, '.claude/skills/speckit-github-pull', '.claude/skills/speckit-github-sync']) {
      for (const f of readdirSync(join(repo, dir))) {
        if (!lstatSync(join(repo, dir, f)).isFile()) continue;
        expect(read(`${dir}/${f}`), `${dir}/${f}`).not.toMatch(/\.specify\/extensions\/github\//);
      }
    }
  });
});
