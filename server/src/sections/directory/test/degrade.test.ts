import { describe, expect, it } from 'vitest';
import { DEGRADED_FEATURES, degradations } from '../domain/degrade.js';

// F01 T029 (AC-F01-6.3): a credential that cannot read group membership says which features degrade and how, and what would
// fix it; it never guesses when the platform has not said.

describe('degradations', () => {
  it('names the three features that degrade when the credential cannot read groups @AC-F01-6.3', () => {
    const list = degradations({ platform: 'github', groupsReadable: false });
    expect(list.map((d) => d.feature)).toEqual(['team-review-requests', 'codeowners-teams', 'load-by-team']);
    expect(list.map((d) => d.feature)).toEqual([...DEGRADED_FEATURES]);
  });

  it('says how each one degrades, in words, and every entry says what would fix it @AC-F01-6.3', () => {
    for (const d of degradations({ platform: 'ado', groupsReadable: false })) {
      expect(d.title.length).toBeGreaterThan(5);
      expect(d.effect.length).toBeGreaterThan(20);
      expect(d.fix.length).toBeGreaterThan(20);
    }
    const [review, owners, load] = degradations({ platform: 'github', groupsReadable: false });
    expect(review?.effect).toMatch(/not recognised as yours/);
    expect(owners?.effect).toMatch(/do not match you/);
    expect(load?.effect).toMatch(/blank/);
  });

  it('points to the platform’s own remedy', () => {
    expect(degradations({ platform: 'github', groupsReadable: false })[0]?.fix).toMatch(/read:org/);
    expect(degradations({ platform: 'ado', groupsReadable: false })[0]?.fix).toMatch(/Graph/);
  });

  it('says nothing when groups are readable', () => {
    expect(degradations({ platform: 'github', groupsReadable: true })).toEqual([]);
  });

  it('says nothing when the platform did not say, rather than guess @AC-F01-6.3', () => {
    expect(degradations({ platform: 'github', groupsReadable: null })).toEqual([]);
  });

  it('uses a generic remedy for a platform it does not know', () => {
    expect(degradations({ platform: 'gitlab', groupsReadable: false })[0]?.fix).toMatch(/permission/);
  });
});
