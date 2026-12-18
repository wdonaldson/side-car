import js from '@eslint/js';
import { builtinRules } from 'eslint/use-at-your-own-risk';
import tseslint from 'typescript-eslint';
import noConsole from './tools/eslint-rules/no-console.ts';
import noLiteralStyle from './tools/eslint-rules/no-literal-style.ts';
import noRawSetting from './tools/eslint-rules/no-raw-setting.ts';
import { ERROR_LINES, SIZE_EXCEPTIONS, SIZE_FILES, SIZE_IGNORES, WARN_LINES } from './scripts/lib/size-limits.ts';

// Project rules (ADR-0007): see tools/eslint-rules. They are loaded through Node's type stripping, so a rule file is erasable TypeScript.
// `max-lines` is there twice, as the core rule and under a second name, because a rule takes one limit: the warning and the error are two rules (F00 T097).
const prdash = {
  rules: { 'no-raw-setting': noRawSetting, 'no-literal-style': noLiteralStyle, 'no-console': noConsole, 'max-lines-warn': builtinRules.get('max-lines') },
};

const WRITES_MESSAGE =
  'Only the actions section may use the connector write port (ADR-0012, constitution IV). Ask actions to perform the write; a write needs an action id minted by a click.';

export default tseslint.config(
  { ignores: ['.dependency-cruiser.cjs', '**/dist/**', '**/node_modules/**', '.specify/**', 'extensions/**', 'docs/**', 'specs/**', 'skills/**', '.claude/**'] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    languageOptions: { globals: { console: 'readonly', process: 'readonly', Buffer: 'readonly', document: 'readonly' } },
  },
  { files: ['**/*.{ts,tsx}'], plugins: { prdash }, rules: { 'prdash/no-raw-setting': 'error', 'prdash/no-console': 'error' } },
  {
    files: ['web/src/**/*.{ts,tsx}'],
    ignores: ['web/src/theme/tokens*'],
    plugins: { prdash },
    rules: { 'prdash/no-literal-style': 'error' },
  },
  {
    // Symbol level, where dependency-cruiser sees only files: nothing but `actions` reaches `.writes` of a connector.
    files: ['server/**/*.ts', 'web/**/*.{ts,tsx}', 'packages/**/*.ts'],
    ignores: ['server/src/sections/actions/**', 'packages/contracts/**', '**/test/**', '**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: "MemberExpression[property.name='writes']", message: WRITES_MESSAGE },
        { selector: "ObjectPattern > Property[key.name='writes']", message: WRITES_MESSAGE },
      ],
    },
  },
  {
    // File size (F00 T097, ADR-0025, scripts/lib/size-limits.ts): a long file is where merge conflicts come from. Warn past WARN_LINES, fail past ERROR_LINES.
    files: SIZE_FILES,
    ignores: SIZE_IGNORES,
    plugins: { prdash },
    rules: {
      'prdash/max-lines-warn': ['warn', { max: WARN_LINES }],
      'max-lines': ['error', { max: ERROR_LINES }],
    },
  },
  // The few files allowed past the limit, each with the task that splits it (SIZE_EXCEPTIONS). A config with no files is an error, so none is added when the list is empty.
  ...(Object.keys(SIZE_EXCEPTIONS).length === 0 ? [] : [{ files: Object.keys(SIZE_EXCEPTIONS), rules: { 'max-lines': 'off' } }]),
);
