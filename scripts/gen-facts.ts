/**
 * gen:facts (F17 T001). Writes docs/criteria-facts.md from the fact catalogue, so the catalogue is documented by
 * construction. `--check` fails when the committed page differs (the criteria section's tests run the same comparison).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

// A dynamic import: the scripts project does not compile the server's sources, tsx runs them.
const docModule = pathToFileURL(fileURLToPath(new URL('../server/src/sections/criteria/domain/catalogue-doc.ts', import.meta.url))).href;
const { renderCatalogueDoc } = (await import(docModule)) as { renderCatalogueDoc: () => string };

const file = fileURLToPath(new URL('../docs/criteria-facts.md', import.meta.url));
const text = renderCatalogueDoc();
if (process.argv.includes('--check')) {
  if (readFileSync(file, 'utf8') !== text) {
    console.error('gen:facts: docs/criteria-facts.md is out of date. Fix: run `npm run gen:facts` and commit it.');
    process.exit(1);
  }
} else {
  writeFileSync(file, text);
  console.log('gen:facts: wrote docs/criteria-facts.md');
}
