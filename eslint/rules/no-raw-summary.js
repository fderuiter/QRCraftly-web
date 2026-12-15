/**
 * Disallow raw `<summary>` JSX elements outside `src/components/ui/Disclosure.tsx`.
 *
 * Centralizes native `<details>`/`<summary>` disclosures in the shared `Disclosure`
 * primitive so every disclosure meets WCAG 2.2 SC 2.5.8 (minimum 24px target height),
 * uses semantic design tokens, and preserves unclipped `:focus-visible` outlines.
 */

export const DISCLOSURE_PRIMITIVE_PATH = 'src/components/ui/Disclosure.tsx';

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow raw <summary> JSX elements outside src/components/ui/Disclosure.tsx; use the shared Disclosure primitive.',
    },
    schema: [],
    messages: {
      noRawSummary:
        'Do not use a raw <summary> element outside {{primitive}}. Import `Disclosure` from `src/components/ui/Disclosure.tsx` so every disclosure meets WCAG 2.2 SC 2.5.8 (minimum 24px target height) and uses semantic design tokens.',
    },
  },
  create(context) {
    const file = context.filename.replace(/\\/g, '/');
    if (file.endsWith(`/${DISCLOSURE_PRIMITIVE_PATH}`) || file === DISCLOSURE_PRIMITIVE_PATH) {
      return {};
    }

    return {
      JSXOpeningElement(node) {
        if (node.name.type === 'JSXIdentifier' && node.name.name === 'summary') {
          context.report({
            node,
            messageId: 'noRawSummary',
            data: { primitive: DISCLOSURE_PRIMITIVE_PATH },
          });
        }
      },
    };
  },
};

export default rule;
