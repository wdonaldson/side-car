// The fact catalogue as a Markdown page (docs/criteria-facts.md), generated so the documentation cannot drift from the
// catalogue (F17 T001, "Fact catalogue documented with type, description, owner section and platform support"). Pure.

import type { FactDefinition } from '@prdash/contracts';
import { FACT_CATALOGUE, FACT_CATALOG_VERSION } from './catalogue.js';

const cell = (s: string): string => s.replace(/\|/g, '\\|');
const platforms = (f: FactDefinition): string => (f.platforms.length === 2 ? 'GitHub, Azure DevOps' : f.platforms[0] === 'github' ? 'GitHub only' : 'Azure DevOps only');
const type = (f: FactDefinition): string => (f.enumValues === undefined ? f.type : `${f.type}: ${f.enumValues.join(', ')}`) + (f.unit === undefined ? '' : ` (${f.unit})`);
const flags = (f: FactDefinition): string =>
  [f.viewerRelative ? 'per viewer' : '', f.perFile === true ? 'per file' : '', f.deprecated === undefined ? '' : `deprecated in ${f.deprecated}`].filter(Boolean).join(', ');

export function renderCatalogueDoc(facts: readonly FactDefinition[] = FACT_CATALOGUE): string {
  const sections = [...new Set(facts.map((f) => f.section))].sort();
  const out = [
    '# Criteria fact catalogue',
    '',
    `Catalogue version ${FACT_CATALOG_VERSION}. **Generated** from \`server/src/sections/criteria/domain/catalogue.ts\` by \`npm run gen:facts\`; do not edit by hand. A criterion reads these facts ([ADR-0014](adr/0014-criteria-engine.md), [F17](../specs/017-configurable-views-and-criteria/spec.md)).`,
    '',
    'To add a fact: define it in the catalogue (type, origin, stratum, owner section, platforms, an example), have the owning section\'s provider declare and fill it, run `npm run gen:facts`. A fact is deprecated by marking it, never removed. A fact no provider fills yet is `unknown` in every criterion.',
    '',
    'Origin: `platform` (read from the platform), `derived` (computed from other facts), `criteria` (defined by a criterion, such as the risk tier), `ai` (quarantined: never in a fast path, bulk pre-filter, risk tier or agent detector). Stratum: a criterion that defines a fact may use only facts of a lower stratum.',
    '',
  ];
  for (const section of sections) {
    out.push(`## Owned by \`${section}\``, '', '| Fact | Type | Origin | Stratum | Platforms | Notes | What it is |', '|---|---|---|---|---|---|---|');
    for (const f of facts.filter((x) => x.section === section)) {
      out.push(`| \`${f.id}\` | ${cell(type(f))} | ${f.origin} | ${f.stratum} | ${platforms(f)} | ${flags(f)} | ${cell(f.description)} |`);
    }
    out.push('');
  }
  return out.join('\n');
}
