/**
 * prdash/no-console (AC-F00-8.4, constitution XI, T072). Code logs through its section's logger
 * (`prdash:<section>:<component>`, from packages/core), never `console`: the logger is what carries the namespace and the
 * correlation id and redacts secrets. Any `console.<method>` outside the places below fails.
 * Allowed: the launchers in `server/src/bin/` (their output is the user interface of a command), tests, tools, scripts, mocks,
 * e2e and config files, none of which run inside a section.
 * Erasable TypeScript only: ESLint loads this file through Node's type stripping.
 */
import type { Rule } from 'eslint';

const ALLOWED = [
  /^server\/src\/bin\//,
  /(^|\/)test\//,
  /\.(test|spec)\.tsx?$/,
  /\.stories\.tsx?$/,
  /^(scripts|tools|mocks|e2e)\//,
  /(^|\/)[\w.-]*\.config\.[cm]?[jt]s$/,
];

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
      console: 'Do not use console.{{method}}. Log through the section logger (the LoggerFactory from packages/core, namespace prdash:<section>:<component>): it adds the namespace and correlation id and redacts secrets (constitution XI). A launcher in server/src/bin/ may print its own output.',
    },
  },
  create(context) {
    if (ALLOWED.some((r) => r.test(relative(context)))) return {};
    return {
      MemberExpression(node) {
        const o = node.object;
        const p = node.property;
        if (o.type !== 'Identifier' || o.name !== 'console') return;
        const method = !node.computed && p.type === 'Identifier' ? p.name : 'method';
        context.report({ node, messageId: 'console', data: { method } });
      },
    };
  },
};

export default rule;
