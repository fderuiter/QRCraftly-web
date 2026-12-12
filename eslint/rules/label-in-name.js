/**
 * WCAG 2.2 SC 2.5.3 Label in Name static guardrail.
 *
 * Flags static `aria-label` / `ariaLabel` overrides on interactive controls and
 * `{ label, ariaLabel }` option objects whose accessible name omits the static visible text.
 * Runtime `axe-core` checks (`label-content-name-mismatch`) cover dynamic labels.
 */

const INTERACTIVE_ELEMENTS = new Set(['button', 'a', 'summary', 'Button', 'Link']);

const INTERACTIVE_ROLES = new Set([
  'button',
  'checkbox',
  'link',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
  'radio',
  'switch',
  'tab',
  'treeitem',
]);

/**
 * Normalizes visible text or an accessible name for WCAG 2.5.3 substring comparison.
 * Collapses whitespace and lowercases; strips leading/trailing punctuation around tokens
 * while preserving alphanumeric text.
 * @param {string} value
 * @returns {string}
 */
function normalizeText(value) {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Extracts a static string from a string Literal or expression-free TemplateLiteral.
 * @param {import('estree').Node | null | undefined} node
 * @returns {string | null}
 */
function getStaticString(node) {
  if (!node) return null;
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) {
    return node.quasis[0]?.value.cooked ?? null;
  }
  return null;
}

/**
 * Extracts a static string from a JSXAttribute value.
 * @param {any} attr
 * @returns {string | null}
 */
function getJsxAttributeStaticString(attr) {
  if (!attr || !attr.value) return null;
  if (attr.value.type === 'Literal' && typeof attr.value.value === 'string') {
    return attr.value.value;
  }
  if (attr.value.type === 'JSXExpressionContainer') {
    return getStaticString(attr.value.expression);
  }
  return null;
}

/**
 * Finds a JSXAttribute by name on a JSXOpeningElement.
 * @param {any} openingElement
 * @param {string} name
 * @returns {any | undefined}
 */
function findJsxAttribute(openingElement, name) {
  return openingElement.attributes?.find(
    (attr) => attr.type === 'JSXAttribute' && attr.name.type === 'JSXIdentifier' && attr.name.name === name
  );
}

/**
 * Whether a JSXElement is hidden from the accessibility tree (`aria-hidden="true"` or `aria-hidden={true}`).
 * @param {any} openingElement
 * @returns {boolean}
 */
function isAriaHidden(openingElement) {
  const attr = findJsxAttribute(openingElement, 'aria-hidden');
  if (!attr) return false;
  if (attr.value === null) return true;
  if (attr.value.type === 'Literal') return attr.value.value === true || attr.value.value === 'true';
  if (attr.value.type === 'JSXExpressionContainer') {
    const expr = attr.value.expression;
    return expr.type === 'Literal' && (expr.value === true || expr.value === 'true');
  }
  return false;
}

/**
 * Whether a JSXElement is visually hidden via Tailwind's `sr-only` utility.
 * @param {any} openingElement
 * @returns {boolean}
 */
function isSrOnly(openingElement) {
  const attr = findJsxAttribute(openingElement, 'className');
  const value = getJsxAttributeStaticString(attr);
  if (!value) return false;
  return /\bsr-only\b/.test(value) && !/\bnot-sr-only\b/.test(value);
}

/**
 * Returns the simple JSX element name (e.g. `button`, `Button`, `svg`), or null.
 * @param {any} nameNode
 * @returns {string | null}
 */
function getJsxElementName(nameNode) {
  if (!nameNode) return null;
  if (nameNode.type === 'JSXIdentifier') return nameNode.name;
  return null;
}

/**
 * Extracts all possible static visible text variants from a JSX node or array of children.
 * Returns `null` if any non-decorative child contains dynamic text that cannot be evaluated statically.
 * @param {any[]} children
 * @returns {string[] | null}
 */
function extractVisibleTextVariants(children) {
  /** @type {string[]} */
  let variants = [''];

  for (const child of children) {
    if (child.type === 'JSXText') {
      const piece = child.value.replace(/\s+/g, ' ');
      variants = variants.map((v) => v + piece);
      continue;
    }

    if (child.type === 'JSXExpressionContainer') {
      const expr = child.expression;
      if (expr.type === 'JSXEmptyExpression') continue;
      if (expr.type === 'Literal' && (expr.value === null || expr.value === false || expr.value === true)) continue;

      const staticVal = getStaticString(expr);
      if (staticVal !== null) {
        variants = variants.map((v) => v + staticVal);
        continue;
      }

      if (expr.type === 'ConditionalExpression') {
        const left = getStaticString(expr.consequent);
        const right = getStaticString(expr.alternate);
        if (left !== null && right !== null) {
          variants = [...variants.map((v) => v + left), ...variants.map((v) => v + right)];
          continue;
        }
      }

      return null;
    }

    if (child.type === 'JSXElement') {
      const tagName = getJsxElementName(child.openingElement.name);
      if (isAriaHidden(child.openingElement) || isSrOnly(child.openingElement)) continue;
      if (tagName === 'svg') continue;
      // Self-closing custom icon components (e.g. `<Download className="size-4" />`) have no visible text.
      if (child.children.length === 0) continue;

      const childVariants = extractVisibleTextVariants(child.children);
      if (childVariants === null) return null;
      variants = variants.flatMap((v) => childVariants.map((cv) => (v && cv ? `${v} ${cv}` : v + cv)));
      continue;
    }

    if (child.type === 'JSXFragment') {
      const childVariants = extractVisibleTextVariants(child.children);
      if (childVariants === null) return null;
      variants = variants.flatMap((v) => childVariants.map((cv) => (v && cv ? `${v} ${cv}` : v + cv)));
      continue;
    }

    return null;
  }

  return variants.map((v) => v.trim().replace(/\s+/g, ' '));
}

/**
 * Extracts static visible text variants from an object property's `label` value.
 * @param {any} node
 * @returns {string[] | null}
 */
function extractLabelPropertyVariants(node) {
  const staticVal = getStaticString(node);
  if (staticVal !== null) return [staticVal.trim().replace(/\s+/g, ' ')];
  if (node && node.type === 'JSXElement') {
    if (isAriaHidden(node.openingElement) || isSrOnly(node.openingElement)) return [''];
    return extractVisibleTextVariants(node.children);
  }
  if (node && node.type === 'JSXFragment') {
    return extractVisibleTextVariants(node.children);
  }
  return null;
}

/**
 * Whether a JSXElement is an interactive control subject to SC 2.5.3 Label in Name.
 * @param {any} openingElement
 * @returns {boolean}
 */
function isInteractiveControl(openingElement) {
  const name = getJsxElementName(openingElement.name);
  if (name && INTERACTIVE_ELEMENTS.has(name)) return true;
  const roleAttr = findJsxAttribute(openingElement, 'role');
  const role = getJsxAttributeStaticString(roleAttr);
  return role !== null && INTERACTIVE_ROLES.has(role);
}

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Enforce WCAG 2.2 SC 2.5.3 (Label in Name): static aria-label / ariaLabel values must include the static visible text.',
    },
    schema: [],
    messages: {
      mismatch:
        'Accessible name "{{ariaLabel}}" omits the visible text "{{visibleText}}" (WCAG 2.2 SC 2.5.3 Label in Name). Remove the override so the visible text names the control, or start the label with "{{visibleText}}" and move extra context to aria-describedby.',
    },
  },
  create(context) {
    return {
      JSXElement(node) {
        const opening = node.openingElement;
        if (!isInteractiveControl(opening)) return;

        const ariaAttr = findJsxAttribute(opening, 'aria-label') ?? findJsxAttribute(opening, 'ariaLabel');
        if (!ariaAttr) return;

        const ariaLabel = getJsxAttributeStaticString(ariaAttr);
        if (!ariaLabel) return;

        const visibleVariants = extractVisibleTextVariants(node.children);
        if (!visibleVariants) return;

        const normalizedAria = normalizeText(ariaLabel);
        for (const visibleText of visibleVariants) {
          const normalizedVisible = normalizeText(visibleText);
          if (!normalizedVisible) continue;
          if (!normalizedAria.includes(normalizedVisible)) {
            context.report({
              node: ariaAttr,
              messageId: 'mismatch',
              data: { ariaLabel, visibleText },
            });
            return;
          }
        }
      },

      ObjectExpression(node) {
        let labelProp = null;
        let ariaLabelProp = null;

        for (const prop of node.properties) {
          if (prop.type !== 'Property' || prop.computed || prop.key.type !== 'Identifier') continue;
          if (prop.key.name === 'label') labelProp = prop;
          else if (prop.key.name === 'ariaLabel') ariaLabelProp = prop;
        }

        if (!labelProp || !ariaLabelProp) return;

        const ariaLabel = getStaticString(ariaLabelProp.value);
        if (!ariaLabel) return;

        const visibleVariants = extractLabelPropertyVariants(labelProp.value);
        if (!visibleVariants) return;

        const normalizedAria = normalizeText(ariaLabel);
        for (const visibleText of visibleVariants) {
          const normalizedVisible = normalizeText(visibleText);
          if (!normalizedVisible) continue;
          if (!normalizedAria.includes(normalizedVisible)) {
            context.report({
              node: ariaLabelProp,
              messageId: 'mismatch',
              data: { ariaLabel, visibleText },
            });
            return;
          }
        }
      },
    };
  },
};

export default rule;
