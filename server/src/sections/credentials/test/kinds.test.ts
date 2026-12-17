import { describe, expect, it } from 'vitest';
import { CREDENTIAL_KINDS, CREDENTIAL_PURPOSES, HOLDERS, KINDS, isHolder, isKind, isPurpose, kindsFor } from '../domain/kinds.js';

// F12 T002: the registry of kinds the add flow offers, and the words it uses.

describe('the kind registry', () => {
  it('describes every kind once, with its own id, a label, a purpose and a platform', () => {
    expect(Object.keys(KINDS).sort()).toEqual([...CREDENTIAL_KINDS].sort());
    for (const id of CREDENTIAL_KINDS) {
      const k = KINDS[id];
      expect(k.id).toBe(id);
      expect(k.label).toMatch(/\S/);
      expect(k.locatorHint).toMatch(/\S/);
      expect(k.purposes.length).toBeGreaterThan(0);
      expect(k.platforms.length).toBeGreaterThan(0);
    }
  });

  it('offers the right kinds for each purpose and platform', () => {
    expect(kindsFor('api', 'github').map((k) => k.id)).toEqual(['file', 'keychain', 'cli-login', 'github-app']);
    expect(kindsFor('api', 'ado').map((k) => k.id)).toEqual(['file', 'keychain', 'cli-login']);
    expect(kindsFor('git', 'github').map((k) => k.id)).toEqual(['ssh-key', 'ssh-agent', 'api-token']);
    expect(kindsFor('git', 'ado').map((k) => k.id)).toEqual(['ssh-key', 'ssh-agent', 'api-token']);
  });

  it('offers no kind that takes a pasted secret', () => {
    for (const id of CREDENTIAL_KINDS) expect(id).not.toMatch(/paste|secret|inline|env/);
  });

  it('recognises its own words and nothing else', () => {
    for (const id of CREDENTIAL_KINDS) expect(isKind(id)).toBe(true);
    for (const p of CREDENTIAL_PURPOSES) expect(isPurpose(p)).toBe(true);
    for (const h of HOLDERS) expect(isHolder(h)).toBe(true);
    for (const bad of ['env', 'engine', '', undefined, 3, null]) {
      expect(isKind(bad)).toBe(false);
      expect(isPurpose(bad)).toBe(false);
      expect(isHolder(bad)).toBe(false);
    }
  });
});
