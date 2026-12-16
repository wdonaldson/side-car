/**
 * prdash/no-raw-setting (AC-F00-5.2, ADR-0006). A setting is read through the settings resolver,
 * `settings.resolver.get(key, scope, who)` (server/src/sections/settings), so the scope cascade applies. Two raw reads exist today, and both fail:
 *   1. `process.env` outside composition roots and config. The environment is deployment config (ADR-0019), read once
 *      in `server/src/config.ts` or a launcher in `server/src/bin/`, never in a section or the web.
 *   2. A string that names the override table, `setting_override`, outside the `settings` and `storage` sections: a
 *      query that skips the resolver.
 * Erasable TypeScript only: ESLint loads this file through Node's type stripping.
 */
import type { Rule } from 'eslint';

/** Files that may read the environment: composition roots, config, tests, tools and development servers. */
const ENV_ALLOWED = [
  /^server\/src\/bin\//,
  /^server\/src\/(registrations|config)\.ts$/,
  /(^|\/)test\//,
  /\.(test|spec)\.tsx?$/,
  /^(scripts|tools|mocks|e2e)\//,
  /(^|\/)[\w.-]*\.config\.[cm]?[jt]s$/,
];
const TABLE_ALLOWED = [/^server\/src\/sections\/(settings|storage)\//, /(^|\/)test\//, /\.(test|spec)\.tsx?$/, /^(scripts|tools|mocks|e2e)\//];

const relative = (context: Rule.RuleContext): string => {
  const file = context.filename.split('\\').join('/');
  const cwd = context.cwd.split('\\').join('/').replace(/\/$/, '');
  return file.startsWith(`${cwd}/`) ? file.slice(cwd.length + 1) : file;
};

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      env: 'Raw settings read: process.env is deployment config. Read a user setting with settings.resolver.get(key, scope, who) from server/src/sections/settings; read deployment config in server/src/config.ts, a composition root only.',
      table: 'Raw settings read: "setting_override" is the settings section\'s table. Read a setting with settings.resolver.get(key, scope, who) from server/src/sections/settings so the scope cascade applies; only the settings and storage sections touch the table.',
    },
  },
  create(context) {
    const file = relative(context);
    const envOk = ENV_ALLOWED.some((r) => r.test(file));
    const tableOk = TABLE_ALLOWED.some((r) => r.test(file));
    return {
      MemberExpression(node) {
        if (envOk) return;
        const o = node.object;
        const p = node.property;
        if (o.type === 'Identifier' && o.name === 'process' && !node.computed && p.type === 'Identifier' && p.name === 'env') {
          context.report({ node, messageId: 'env' });
        }
      },
      Literal(node) {
        if (!tableOk && typeof node.value === 'string' && /\bsetting_override\b/.test(node.value)) context.report({ node, messageId: 'table' });
      },
      TemplateElement(node) {
        if (!tableOk && /\bsetting_override\b/.test(node.value.cooked ?? node.value.raw)) context.report({ node, messageId: 'table' });
      },
    };
  },
};

export default rule;
