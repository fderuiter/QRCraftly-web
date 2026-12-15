/**
 * QRCraftly's own ESLint rules, registered as the `qrcraftly` plugin.
 *
 * The security rules replace `eslint-plugin-security` (GitHub issue #1193):
 * - `no-unsafe-regex`: regexes that can backtrack catastrophically (ReDoS);
 * - `no-non-literal-regexp`: `RegExp` built from a value that is not a literal;
 * - `no-bidi-characters`: Unicode bidi controls in source (Trojan Source, CVE-2021-42574);
 * - `exec-through-helper`: `child_process` used outside the exec helpers AGENTS.md names.
 *
 * `tailwind-classes` checks Tailwind class order, duplicates, contradictions, shorthands and
 * needless arbitrary values (ADR 0046, #1194); it replaces `eslint-plugin-tailwindcss`.
 *
 * `no-type-assertions` is `@typescript-eslint/consistent-type-assertions` with a message that says
 * how to fix the error and where the legacy list lives (#1607).
 *
 * `design-tokens` rejects raw palette colours and arbitrary colour or size values in the same
 * class strings (#1045, #1617); it replaces `scripts/design_token_audit.js`.
 *
 * `no-file-url-to-path-import-meta` disallows calling `fileURLToPath` on `import.meta.url` so
 * Node scripts and tests use native `import.meta.dirname` and `import.meta.filename`.
 *
 * `label-in-name` enforces WCAG 2.2 SC 2.5.3 by flagging static `aria-label` / `ariaLabel`
 * values that omit static visible text.
 *
 * `no-raw-summary` rejects raw `<summary>` JSX elements outside `src/components/ui/Disclosure.tsx`
 * so all native disclosures satisfy WCAG 2.2 SC 2.5.8 target sizing.
 */
import tseslint from 'typescript-eslint';
import { findUnsafeRegex } from './regexAnalysis.js';
import designTokens from './design-tokens.js';
import labelInName from './label-in-name.js';
import noRawSummary from './no-raw-summary.js';
import tailwindClasses from './tailwind-classes.js';

/** The only modules allowed to import `child_process`. */
export const EXEC_HELPERS = ['scripts/utils/execHelper.js', 'tests/utils/execHelper.ts'];

/**
 * The static text of a string literal or an expression-free template, or null.
 * @param {import('estree').Node | undefined} node
 * @returns {string | null}
 */
function staticString(node) {
  if (!node) return null;
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked ?? null;
  return null;
}

/**
 * Whether a call or `new` expression builds a `RegExp`.
 * @param {import('estree').CallExpression | import('estree').NewExpression} node
 * @returns {boolean}
 */
function isRegExpConstructor(node) {
  return node.callee.type === 'Identifier' && node.callee.name === 'RegExp';
}

/** @type {import('eslint').Rule.RuleModule} */
const noUnsafeRegex = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow regular expressions that can backtrack catastrophically (ReDoS)' },
    schema: [],
    messages: {
      unsafe: 'This regular expression can backtrack catastrophically: {{reason}}. Rewrite it so no repeated part can match the same text two ways.',
    },
  },
  create(context) {
    /**
     * @param {import('estree').Node} node
     * @param {string} pattern
     */
    function check(node, pattern) {
      let reason = null;
      try {
        reason = findUnsafeRegex(pattern);
      } catch {
        reason = null;
      }
      if (reason) context.report({ node, messageId: 'unsafe', data: { reason } });
    }
    return {
      Literal(node) {
        if ('regex' in node && node.regex) check(node, node.regex.pattern);
      },
      'CallExpression, NewExpression'(/** @type {import('estree').CallExpression | import('estree').NewExpression} */ node) {
        if (!isRegExpConstructor(node)) return;
        const pattern = staticString(/** @type {import('estree').Node | undefined} */ (node.arguments[0]));
        if (pattern !== null) check(node, pattern);
      },
    };
  },
};

/** @type {import('eslint').Rule.RuleModule} */
const noNonLiteralRegexp = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow RegExp built from a non-literal pattern' },
    schema: [],
    messages: {
      nonLiteral:
        'RegExp is built from a value that is not a literal, so its pattern (and its backtracking) is not reviewable. Use a regex literal, or disable this line with a `--` reason saying where the pattern comes from and why it is safe.',
    },
  },
  create(context) {
    return {
      'CallExpression, NewExpression'(/** @type {import('estree').CallExpression | import('estree').NewExpression} */ node) {
        if (!isRegExpConstructor(node) || node.arguments.length === 0) return;
        const pattern = /** @type {import('estree').Node} */ (node.arguments[0]);
        if (pattern.type === 'Literal' && 'regex' in pattern) return;
        if (staticString(pattern) === null) context.report({ node, messageId: 'nonLiteral' });
      },
    };
  },
};

const BIDI = /[\u202A-\u202E\u2066-\u2069]/g;

/** @type {import('eslint').Rule.RuleModule} */
const noBidiCharacters = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow Unicode bidirectional control characters (Trojan Source, CVE-2021-42574)' },
    schema: [],
    messages: {
      bidi: 'Unicode bidi control character U+{{code}} can make code read differently from how it runs (Trojan Source). Remove it, or write it as an escape such as \\u{{code}}.',
    },
  },
  create(context) {
    return {
      Program() {
        const { text } = context.sourceCode;
        for (const match of text.matchAll(BIDI)) {
          const index = match.index ?? 0;
          const start = context.sourceCode.getLocFromIndex(index);
          const end = context.sourceCode.getLocFromIndex(index + 1);
          const code = match[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, '0');
          context.report({ loc: { start, end }, messageId: 'bidi', data: { code } });
        }
      },
    };
  },
};

/**
 * @param {string} name
 * @returns {boolean}
 */
const isChildProcess = name => name === 'child_process' || name === 'node:child_process';

/** @type {import('eslint').Rule.RuleModule} */
const execThroughHelper = {
  meta: {
    type: 'problem',
    docs: { description: 'Run processes only through scripts/utils/execHelper.js or tests/utils/execHelper.ts' },
    schema: [],
    messages: {
      direct:
        'Import child_process only in {{helpers}}. Use execBinary or spawnBinary from the helper, so commands resolve the same way on Windows, macOS and Linux.',
    },
  },
  create(context) {
    const file = context.filename.replace(/\\/g, '/');
    if (EXEC_HELPERS.some(helper => file.endsWith(`/${helper}`) || file === helper)) return {};
    const data = { helpers: EXEC_HELPERS.join(' and ') };
    /**
     * @param {import('estree').Node} node
     * @param {import('estree').Node | undefined | null} source
     */
    function check(node, source) {
      const name = staticString(source ?? undefined);
      if (name !== null && isChildProcess(name)) context.report({ node, messageId: 'direct', data });
    }
    return {
      ImportDeclaration(node) {
        check(node, node.source);
      },
      ImportExpression(node) {
        check(node, node.source);
      },
      ExportNamedDeclaration(node) {
        check(node, node.source);
      },
      ExportAllDeclaration(node) {
        check(node, node.source);
      },
      CallExpression(node) {
        if (node.callee.type === 'Identifier' && node.callee.name === 'require') {
          check(node, /** @type {import('estree').Node | undefined} */ (node.arguments[0]));
        }
      },
    };
  },
};

const stockTypeAssertions = tseslint.plugin.rules['consistent-type-assertions'];

/** What the type assertion error says, so whoever hits it knows the fix (#1607). */
export const TYPE_ASSERTION_MESSAGE =
  'Do not use `as` to assert a type. Fix: parse or narrow the value with a type guard (see src/packages/core for examples) or use `as const`. Loose assertions in src/ are only allowed for files in eslint/legacy-type-assertions.js, which may only shrink.';

/**
 * The stock rule unchanged, with its `never` message replaced. ESLint reads a report's text from
 * the registered rule's `meta.messages`, so the stock `create` can be reused as is.
 * @type {import('eslint').Rule.RuleModule}
 */
const noTypeAssertions = {
  ...stockTypeAssertions,
  meta: { ...stockTypeAssertions.meta, messages: { ...stockTypeAssertions.meta.messages, never: TYPE_ASSERTION_MESSAGE } },
};

/**
 * Whether a node is `import.meta.url` (dot or bracket access).
 * @param {import('estree').Node | undefined} node
 * @returns {boolean}
 */
function isImportMetaUrl(node) {
  if (!node || node.type !== 'MemberExpression') return false;
  if (node.object.type !== 'MetaProperty' || node.object.meta.name !== 'import' || node.object.property.name !== 'meta') {
    return false;
  }
  if (!node.computed) return node.property.type === 'Identifier' && node.property.name === 'url';
  return node.property.type === 'Literal' && node.property.value === 'url';
}

/**
 * Whether a call expression invokes `fileURLToPath(...)` or `*.fileURLToPath(...)`.
 * @param {import('estree').CallExpression} node
 * @returns {boolean}
 */
function isFileUrlToPathCall(node) {
  if (node.callee.type === 'Identifier') return node.callee.name === 'fileURLToPath';
  return (
    node.callee.type === 'MemberExpression' &&
    !node.callee.computed &&
    node.callee.property.type === 'Identifier' &&
    node.callee.property.name === 'fileURLToPath'
  );
}

/** @type {import('eslint').Rule.RuleModule} */
const noFileUrlToPathImportMeta = {
  meta: {
    type: 'suggestion',
    docs: { description: 'Disallow calling fileURLToPath on import.meta.url; prefer import.meta.dirname or import.meta.filename' },
    schema: [],
    messages: {
      preferImportMeta:
        'Use `import.meta.dirname` or `import.meta.filename` instead of calling `fileURLToPath` on `import.meta.url`. Node 22+ provides both natively.',
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (!isFileUrlToPathCall(node)) return;
        const firstArg = /** @type {import('estree').Node | undefined} */ (node.arguments[0]);
        if (isImportMetaUrl(firstArg)) {
          context.report({ node, messageId: 'preferImportMeta' });
        }
      },
    };
  },
};

export default {
  meta: { name: 'qrcraftly' },
  rules: {
    'no-unsafe-regex': noUnsafeRegex,
    'no-non-literal-regexp': noNonLiteralRegexp,
    'no-bidi-characters': noBidiCharacters,
    'exec-through-helper': execThroughHelper,
    'tailwind-classes': tailwindClasses,
    'no-type-assertions': noTypeAssertions,
    'design-tokens': designTokens,
    'no-file-url-to-path-import-meta': noFileUrlToPathImportMeta,
    'label-in-name': labelInName,
    'no-raw-summary': noRawSummary,
  },
};
