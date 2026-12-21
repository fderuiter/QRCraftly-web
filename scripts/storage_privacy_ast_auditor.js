import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { walkFiles } from './utils/sourceFiles.js';
import { runFileAudit } from './utils/auditRunner.js';

const require = createRequire(import.meta.url);
// typescript ships as CJS without an `exports` field; use createRequire so the
// CJS resolver can find it even when pnpm hoists it to a parent node_modules.
const ts = require('typescript');

const repoRoot = path.join(import.meta.dirname, '..');

// Approved storage keys allowed in client-side persistent storage operations
export const ALLOWED_STORAGE_KEYS = new Set([
  'qrcraftly:theme',
  'qrcraftly:brand-templates',
  '__test__'
]);

// Banned persistent storage APIs when accessed directly as identifiers
const BANNED_STORAGE_APIS = new Set([
  'sessionStorage',
  'indexedDB',
  'cookie',
  'document.cookie',
  'cookieStore',
  'caches',
]);

// Banned persistent storage APIs when accessed as properties or bracketed keys on any receiver
const BANNED_PROPERTY_STORAGE_APIS = new Set([
  'sessionStorage',
  'indexedDB',
  'cookieStore',
  'caches',
  'getDirectory',
]);

// Global receiver identifiers that alias the global object
const GLOBAL_RECEIVERS = new Set(['window', 'globalThis', 'self']);

// Standard Storage methods that take a key as their first argument
const STORAGE_KEY_METHODS = new Set(['getItem', 'setItem', 'removeItem']);

// Standard Storage methods allowed on localStorage
const STANDARD_STORAGE_METHODS = new Set([
  'getItem',
  'setItem',
  'removeItem',
  'clear',
  'key',
]);

// Standard Storage properties and methods allowed for direct dot access on localStorage
const STANDARD_STORAGE_PROPERTIES = new Set([
  ...STANDARD_STORAGE_METHODS,
  'length',
]);

// Binding kinds that represent sensitive storage/global/document/navigator references.
// When a mutable variable holding one of these is reassigned to an unknown expression,
// we retain the sensitive binding (fail closed).
const SENSITIVE_BINDING_KINDS = new Set([
  'global',
  'document',
  'localStorage',
  'storageMethod',
  'storageConstructor',
  'storagePrototype',
  'navigator',
  'navigatorStorage',
  'function',
]);

const EXCLUDE_DIRS = ['node_modules', '.git', 'dist', 'build', 'coverage'];
const EXCLUDE_FILES = [
  'scripts/storage_privacy_ast_auditor.js',
  'tests/storage_privacy_ast_auditor.test.ts'
];

/**
 * Checks whether a file should be excluded from scanning.
 */
export function isExcludedFile(filePath) {
  const relativePath = path.relative(repoRoot, filePath).replace(/\\/g, '/');
  if (EXCLUDE_FILES.includes(relativePath)) return true;
  if (EXCLUDE_DIRS.some(d => relativePath.split('/').includes(d))) return true;
  if (
    relativePath.endsWith('.test.ts') ||
    relativePath.endsWith('.test.tsx') ||
    relativePath.endsWith('.spec.ts') ||
    relativePath.endsWith('.spec.tsx') ||
    relativePath.startsWith('tests/') ||
    relativePath.startsWith('e2e/')
  ) {
    return true;
  }
  if (!relativePath.endsWith('.ts') && !relativePath.endsWith('.tsx') && !relativePath.endsWith('.js') && !relativePath.endsWith('.jsx')) {
    return true;
  }
  return false;
}

/**
 * Creates a lexical scope node.
 */
function createScope(parent = null, isFunctionScope = false) {
  return {
    parent,
    bindings: new Map(),
    isFunctionScope,
  };
}

/**
 * Finds the nearest enclosing function (or file root) scope for `var` bindings.
 */
function getFunctionScope(scope) {
  let current = scope;
  while (current && !current.isFunctionScope && current.parent) {
    current = current.parent;
  }
  return current;
}

/**
 * Looks up a binding by identifier name along the lexical scope chain.
 */
function lookupBinding(scope, name) {
  let current = scope;
  while (current) {
    if (current.bindings.has(name)) {
      return current.bindings.get(name);
    }
    current = current.parent;
  }
  return null;
}

/**
 * Finds the scope in the chain where `name` is currently bound.
 */
function findScopeWithBinding(scope, name) {
  let current = scope;
  while (current) {
    if (current.bindings.has(name)) {
      return current;
    }
    current = current.parent;
  }
  return null;
}

/**
 * Unwraps parenthesized, non-null assertion, and TypeScript type assertion expressions.
 */
function unwrapExpression(node) {
  let current = node;
  while (
    current &&
    (ts.isParenthesizedExpression(current) ||
      ts.isNonNullExpression(current) ||
      ts.isAsExpression(current) ||
      ts.isTypeAssertionExpression(current) ||
      ts.isSatisfiesExpression(current))
  ) {
    current = current.expression;
  }
  return current;
}

/**
 * Statically evaluates a string node expression, resolving immutable local `const`
 * string identifiers when a lexical scope is provided.
 */
export function evaluateExpression(node, scope = null) {
  const expr = unwrapExpression(node);
  if (!expr) return null;
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
    return expr.text;
  }
  if (ts.isIdentifier(expr) && scope) {
    const binding = lookupBinding(scope, expr.text);
    if (binding && binding.kind === 'constString') {
      return binding.value;
    }
    return null;
  }
  if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = evaluateExpression(expr.left, scope);
    const right = evaluateExpression(expr.right, scope);
    if (left !== null && right !== null) {
      return left + right;
    }
  }
  if (ts.isTemplateExpression(expr)) {
    let text = expr.head.text;
    for (const span of expr.templateSpans) {
      const spanValue = evaluateExpression(span.expression, scope);
      if (spanValue === null) return null;
      text += spanValue + span.literal.text;
    }
    return text;
  }
  return null;
}

/**
 * Extracts a property name from a BindingElement or PropertyAssignment/ShorthandPropertyAssignment.
 */
function getPropertyNameFromBindingElement(element, scope) {
  if (element.propertyName) {
    const prop = element.propertyName;
    if (ts.isIdentifier(prop) || ts.isStringLiteral(prop) || ts.isNumericLiteral(prop)) {
      return prop.text;
    }
    if (ts.isComputedPropertyName(prop)) {
      return evaluateExpression(prop.expression, scope);
    }
    return null;
  }
  if (ts.isIdentifier(element.name)) {
    return element.name.text;
  }
  return null;
}

/**
 * Extracts a property name from an ObjectLiteralElementLike in a destructuring assignment.
 */
function getPropertyNameFromAssignmentElement(element, scope) {
  if (ts.isShorthandPropertyAssignment(element)) {
    return element.name.text;
  }
  if (ts.isPropertyAssignment(element)) {
    const prop = element.name;
    if (ts.isIdentifier(prop) || ts.isStringLiteral(prop) || ts.isNumericLiteral(prop)) {
      return prop.text;
    }
    if (ts.isComputedPropertyName(prop)) {
      return evaluateExpression(prop.expression, scope);
    }
  }
  return null;
}

/**
 * Checks whether an AST node is a function-like node that creates a function scope.
 */
function isFunctionLikeNode(node) {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node) ||
    ts.isConstructorDeclaration(node)
  );
}

/**
 * Checks whether an expression node is the direct callee of a CallExpression
 * (accounting for optional parentheses or non-null assertions).
 */
function isCallCallee(node) {
  let current = node;
  while (
    current &&
    current.parent &&
    (ts.isParenthesizedExpression(current.parent) ||
      ts.isNonNullExpression(current.parent) ||
      ts.isAsExpression(current.parent) ||
      ts.isTypeAssertionExpression(current.parent) ||
      ts.isSatisfiesExpression(current.parent))
  ) {
    current = current.parent;
  }
  return Boolean(current && current.parent && ts.isCallExpression(current.parent) && current.parent.expression === current);
}

/**
 * Audit a single source file for unauthorized browser storage calls.
 */
export function auditStorageFile(filePath) {
  const absolutePath = path.resolve(filePath);
  if (!fs.existsSync(absolutePath)) return [];

  const relativePath = path.relative(repoRoot, absolutePath).replace(/\\/g, '/');
  if (isExcludedFile(absolutePath)) return [];

  const content = fs.readFileSync(absolutePath, 'utf8');
  const sourceFile = ts.createSourceFile(
    relativePath,
    content,
    ts.ScriptTarget.Latest,
    true
  );

  const violations = [];
  const functionReturnCache = new WeakMap();
  const activeFunctionInference = new WeakSet();

  function addViolation(node, type, message, key = null) {
    const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart());
    violations.push({
      file: relativePath,
      line: line + 1,
      character: character + 1,
      type,
      message,
      key,
      text: node.getText(sourceFile)
    });
  }

  /**
   * Infers whether a simple intra-file helper function returns a tracked storage/global/document/navigator binding.
   */
  function resolveFunctionReturnBinding(fnNode, outerScope) {
    if (functionReturnCache.has(fnNode)) {
      return functionReturnCache.get(fnNode);
    }
    if (activeFunctionInference.has(fnNode)) {
      return null;
    }
    activeFunctionInference.add(fnNode);

    let inferred = null;
    try {
      const fnScope = createScope(outerScope, true);
      if (fnNode.parameters) {
        for (const param of fnNode.parameters) {
          bindDeclarationName(param.name, param.initializer ?? null, false, fnScope, false);
        }
      }

      if (!fnNode.body) {
        inferred = null;
      } else if (!ts.isBlock(fnNode.body)) {
        const exprBinding = classifyExpression(fnNode.body, fnScope);
        if (exprBinding && SENSITIVE_BINDING_KINDS.has(exprBinding.kind)) {
          inferred = exprBinding;
        }
      } else {
        const inspectBlock = (node, scope) => {
          if (inferred) return;
          if (ts.isReturnStatement(node)) {
            if (node.expression) {
              const retBinding = classifyExpression(node.expression, scope);
              if (retBinding && SENSITIVE_BINDING_KINDS.has(retBinding.kind)) {
                inferred = retBinding;
              }
            }
            return;
          }
          if (isFunctionLikeNode(node)) {
            // Do not inspect return statements of nested functions
            return;
          }
          if (ts.isBlock(node)) {
            const blockScope = createScope(scope, false);
            registerHoistedFunctions(node.statements, blockScope);
            for (const stmt of node.statements) {
              inspectBlock(stmt, blockScope);
              if (inferred) return;
            }
            return;
          }
          if (ts.isVariableStatement(node)) {
            const declList = node.declarationList;
            const isConst = Boolean(declList.flags & ts.NodeFlags.Const);
            const isLet = Boolean(declList.flags & ts.NodeFlags.Let);
            const targetScope = isConst || isLet ? scope : getFunctionScope(scope);
            for (const decl of declList.declarations) {
              bindDeclarationName(decl.name, decl.initializer ?? null, isConst, targetScope, false);
            }
            return;
          }
          if (
            ts.isExpressionStatement(node) &&
            ts.isBinaryExpression(node.expression) &&
            node.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken
          ) {
            applyAssignment(node.expression.left, node.expression.right, scope, false);
            return;
          }
          ts.forEachChild(node, (child) => inspectBlock(child, scope));
        };

        registerHoistedFunctions(fnNode.body.statements, fnScope);
        for (const stmt of fnNode.body.statements) {
          inspectBlock(stmt, fnScope);
          if (inferred) break;
        }
      }
    } finally {
      activeFunctionInference.delete(fnNode);
    }

    functionReturnCache.set(fnNode, inferred);
    return inferred;
  }

  /**
   * Classifies an expression node into a tracked binding kind or null.
   */
  function classifyExpression(node, scope) {
    const expr = unwrapExpression(node);
    if (!expr) return null;

    if (ts.isIdentifier(expr)) {
      const name = expr.text;
      const binding = scope ? lookupBinding(scope, name) : null;
      if (binding) {
        if (binding.kind === 'unknown' || binding.kind === 'constString') {
          return null;
        }
        return binding;
      }
      if (GLOBAL_RECEIVERS.has(name)) return { kind: 'global' };
      if (name === 'document') return { kind: 'document' };
      if (name === 'localStorage') return { kind: 'localStorage' };
      if (name === 'navigator') return { kind: 'navigator' };
      if (name === 'Storage') return { kind: 'storageConstructor' };
      return null;
    }

    if (ts.isPropertyAccessExpression(expr)) {
      const prop = expr.name.text;
      if (prop === 'localStorage') return { kind: 'localStorage' };
      const receiver = classifyExpression(expr.expression, scope);
      if (receiver?.kind === 'global') {
        if (GLOBAL_RECEIVERS.has(prop)) return { kind: 'global' };
        if (prop === 'document') return { kind: 'document' };
        if (prop === 'navigator') return { kind: 'navigator' };
        if (prop === 'Storage') return { kind: 'storageConstructor' };
      }
      if (receiver?.kind === 'storageConstructor' && prop === 'prototype') {
        return { kind: 'storagePrototype' };
      }
      if (receiver?.kind === 'navigator' && prop === 'storage') {
        return { kind: 'navigatorStorage' };
      }
      if (
        (receiver?.kind === 'localStorage' || receiver?.kind === 'storagePrototype') &&
        STANDARD_STORAGE_METHODS.has(prop)
      ) {
        return { kind: 'storageMethod', method: prop };
      }
      return null;
    }

    if (ts.isElementAccessExpression(expr)) {
      const prop = evaluateExpression(expr.argumentExpression, scope);
      if (prop === null) return null;
      if (prop === 'localStorage') return { kind: 'localStorage' };
      const receiver = classifyExpression(expr.expression, scope);
      if (receiver?.kind === 'global') {
        if (GLOBAL_RECEIVERS.has(prop)) return { kind: 'global' };
        if (prop === 'document') return { kind: 'document' };
        if (prop === 'navigator') return { kind: 'navigator' };
        if (prop === 'Storage') return { kind: 'storageConstructor' };
      }
      if (receiver?.kind === 'storageConstructor' && prop === 'prototype') {
        return { kind: 'storagePrototype' };
      }
      if (receiver?.kind === 'navigator' && prop === 'storage') {
        return { kind: 'navigatorStorage' };
      }
      if (
        (receiver?.kind === 'localStorage' || receiver?.kind === 'storagePrototype') &&
        STANDARD_STORAGE_METHODS.has(prop)
      ) {
        return { kind: 'storageMethod', method: prop };
      }
      return null;
    }

    if (ts.isCallExpression(expr)) {
      const callee = unwrapExpression(expr.expression);
      const isBindCall =
        (ts.isPropertyAccessExpression(callee) && callee.name.text === 'bind') ||
        (ts.isElementAccessExpression(callee) && evaluateExpression(callee.argumentExpression, scope) === 'bind');
      if (isBindCall) {
        const target = classifyExpression(callee.expression, scope);
        if (target?.kind === 'storageMethod' && expr.arguments.length <= 1) {
          return target;
        }
      }
      const calleeBinding = classifyExpression(callee, scope);
      if (calleeBinding?.kind === 'function') {
        return resolveFunctionReturnBinding(calleeBinding.node, calleeBinding.scope);
      }
      return null;
    }

    if (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr)) {
      return { kind: 'function', node: expr, scope };
    }

    if (
      ts.isBinaryExpression(expr) &&
      (expr.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
        expr.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
        expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken)
    ) {
      const left = classifyExpression(expr.left, scope);
      if (left && SENSITIVE_BINDING_KINDS.has(left.kind)) return left;
      const right = classifyExpression(expr.right, scope);
      if (right && SENSITIVE_BINDING_KINDS.has(right.kind)) return right;
      return null;
    }

    if (ts.isConditionalExpression(expr)) {
      const whenTrue = classifyExpression(expr.whenTrue, scope);
      if (whenTrue && SENSITIVE_BINDING_KINDS.has(whenTrue.kind)) return whenTrue;
      const whenFalse = classifyExpression(expr.whenFalse, scope);
      if (whenFalse && SENSITIVE_BINDING_KINDS.has(whenFalse.kind)) return whenFalse;
      return null;
    }

    return null;
  }

  function isDocumentObject(node, scope) {
    return classifyExpression(node, scope)?.kind === 'document';
  }

  function isLocalStorageObject(node, scope) {
    return classifyExpression(node, scope)?.kind === 'localStorage';
  }

  function isNavigatorObject(node, scope) {
    return classifyExpression(node, scope)?.kind === 'navigator';
  }

  /**
   * Derives the binding for a property destructured from `sourceBinding`, and optionally
   * reports violations when destructuring banned storage properties or keys.
   */
  function resolveDestructuredProperty(reportNode, propName, sourceBinding, reportViolations) {
    if (!sourceBinding) return null;

    if (sourceBinding.kind === 'document') {
      if (propName === 'cookie') {
        if (reportViolations) {
          addViolation(
            reportNode,
            'Unauthorized Cookie Storage Call',
            `Direct access to document.cookie is prohibited. Zero-transit privacy policy mandates volatile in-memory storage.`
          );
        }
        return null;
      }
      return null;
    }

    if (sourceBinding.kind === 'navigator') {
      if (propName === 'storage') {
        if (reportViolations) {
          addViolation(
            reportNode,
            'Unauthorized Persistent Storage API Call',
            `Use of banned storage API 'navigator.storage' (OPFS). Transient QR payload and persistent application data must conform to privacy boundaries.`
          );
        }
        return { kind: 'navigatorStorage' };
      }
      return null;
    }

    if (sourceBinding.kind === 'navigatorStorage') {
      if (propName === 'getDirectory') {
        if (reportViolations) {
          addViolation(
            reportNode,
            'Unauthorized Persistent Storage API Call',
            `Use of banned storage API 'getDirectory' (OPFS). Transient QR payload and persistent application data must conform to privacy boundaries.`
          );
        }
        return null;
      }
      return null;
    }

    if (sourceBinding.kind === 'global') {
      if (propName !== null && BANNED_PROPERTY_STORAGE_APIS.has(propName)) {
        if (reportViolations) {
          addViolation(
            reportNode,
            'Unauthorized Persistent Storage API Call',
            `Use of banned storage API '${propName}'. Transient QR payload and persistent application data must conform to privacy boundaries.`
          );
        }
        return null;
      }
      if (propName === 'localStorage') return { kind: 'localStorage' };
      if (propName === 'document') return { kind: 'document' };
      if (propName === 'navigator') return { kind: 'navigator' };
      if (propName === 'Storage') return { kind: 'storageConstructor' };
      if (propName !== null && GLOBAL_RECEIVERS.has(propName)) return { kind: 'global' };
      return null;
    }

    if (sourceBinding.kind === 'storageConstructor') {
      if (propName === 'prototype') {
        return { kind: 'storagePrototype' };
      }
      return null;
    }

    if (sourceBinding.kind === 'storagePrototype') {
      if (propName !== null && STANDARD_STORAGE_METHODS.has(propName)) {
        return { kind: 'storageMethod', method: propName };
      }
      return null;
    }

    if (sourceBinding.kind === 'localStorage') {
      if (propName !== null && STANDARD_STORAGE_METHODS.has(propName)) {
        return { kind: 'storageMethod', method: propName };
      }
      if (propName === 'length') {
        return null;
      }
      if (reportViolations) {
        if (propName === null) {
          addViolation(
            reportNode,
            'Unresolvable Dynamic Storage Key',
            `Destructured access on localStorage uses an unresolvable dynamic key. All persistent storage keys must be statically allowlisted.`
          );
        } else if (!ALLOWED_STORAGE_KEYS.has(propName)) {
          addViolation(
            reportNode,
            'Unauthorized Persistent Storage Key',
            `Destructured property access '${propName}' on localStorage is prohibited. Persistent storage requires an allowlisted key through standard Storage methods.`,
            propName
          );
        }
      }
      return null;
    }

    return null;
  }

  /**
   * Binds a variable or parameter BindingName (identifier or destructuring pattern) in `targetScope`.
   */
  function bindDeclarationName(nameNode, initializerNode, isConst, targetScope, reportViolations) {
    let initBinding = initializerNode ? classifyExpression(initializerNode, targetScope) : null;
    if (!initBinding && isConst && initializerNode) {
      const constStr = evaluateExpression(initializerNode, targetScope);
      if (constStr !== null) {
        initBinding = { kind: 'constString', value: constStr };
      }
    }

    bindResolvedBinding(nameNode, initBinding, targetScope, reportViolations);
  }

  /**
   * Recursively binds a pre-resolved binding to an identifier or ObjectBindingPattern/ArrayBindingPattern.
   */
  function bindResolvedBinding(nameNode, resolvedBinding, targetScope, reportViolations) {
    if (ts.isIdentifier(nameNode)) {
      targetScope.bindings.set(nameNode.text, resolvedBinding ?? { kind: 'unknown' });
      return;
    }

    if (ts.isObjectBindingPattern(nameNode)) {
      for (const element of nameNode.elements) {
        if (element.dotDotDotToken) {
          bindResolvedBinding(
            element.name,
            resolvedBinding && SENSITIVE_BINDING_KINDS.has(resolvedBinding.kind) ? resolvedBinding : null,
            targetScope,
            reportViolations
          );
          continue;
        }
        const propName = getPropertyNameFromBindingElement(element, targetScope);
        const derived = resolveDestructuredProperty(element, propName, resolvedBinding, reportViolations);
        const fallbackBinding =
          !derived && element.initializer ? classifyExpression(element.initializer, targetScope) : null;
        bindResolvedBinding(element.name, derived ?? fallbackBinding, targetScope, reportViolations);
      }
      return;
    }

    if (ts.isArrayBindingPattern(nameNode)) {
      for (const element of nameNode.elements) {
        if (ts.isOmittedExpression(element)) continue;
        const fallbackBinding = element.initializer ? classifyExpression(element.initializer, targetScope) : null;
        bindResolvedBinding(element.name, fallbackBinding, targetScope, reportViolations);
      }
    }
  }

  /**
   * Updates an existing lexical binding on assignment (`lhs = rhs`), failing closed when
   * a sensitive receiver/method is reassigned to an unknown expression.
   */
  function updateAssignedIdentifier(name, rhsBinding, scope) {
    const existingScope = findScopeWithBinding(scope, name);
    const targetScope = existingScope ?? scope;
    const previous = targetScope.bindings.get(name);

    if (rhsBinding && SENSITIVE_BINDING_KINDS.has(rhsBinding.kind)) {
      targetScope.bindings.set(name, rhsBinding);
      return;
    }

    // Fail closed: keep sensitive storage/document/navigator/global tracking if reassigned to an unknown receiver
    if (previous && SENSITIVE_BINDING_KINDS.has(previous.kind)) {
      return;
    }

    // Mutable variables can never become immutable constString bindings
    targetScope.bindings.set(name, { kind: 'unknown' });
  }

  /**
   * Applies an assignment expression (`lhs = rhs`) to the scope table, supporting
   * both identifier assignments and object destructuring assignments.
   */
  function applyAssignment(lhsNode, rhsNode, scope, reportViolations) {
    const lhs = unwrapExpression(lhsNode);
    const rhsBinding = classifyExpression(rhsNode, scope);
    applyAssignedBinding(lhs, rhsBinding, scope, reportViolations);
  }

  /**
   * Recursively applies a resolved RHS binding to an assignment target (identifier or object literal pattern).
   */
  function applyAssignedBinding(lhsNode, rhsBinding, scope, reportViolations) {
    const lhs = unwrapExpression(lhsNode);
    if (!lhs) return;

    if (ts.isIdentifier(lhs)) {
      updateAssignedIdentifier(lhs.text, rhsBinding, scope);
      return;
    }

    if (ts.isObjectLiteralExpression(lhs)) {
      for (const prop of lhs.properties) {
        if (ts.isSpreadAssignment(prop)) {
          applyAssignedBinding(
            prop.expression,
            rhsBinding && SENSITIVE_BINDING_KINDS.has(rhsBinding.kind) ? rhsBinding : null,
            scope,
            reportViolations
          );
          continue;
        }
        const propName = getPropertyNameFromAssignmentElement(prop, scope);
        const derived = resolveDestructuredProperty(prop, propName, rhsBinding, reportViolations);
        if (ts.isShorthandPropertyAssignment(prop)) {
          updateAssignedIdentifier(prop.name.text, derived, scope);
        } else if (ts.isPropertyAssignment(prop)) {
          let targetExpr = prop.initializer;
          if (
            ts.isBinaryExpression(targetExpr) &&
            targetExpr.operatorToken.kind === ts.SyntaxKind.EqualsToken
          ) {
            targetExpr = targetExpr.left;
          }
          applyAssignedBinding(targetExpr, derived, scope, reportViolations);
        }
      }
    }
  }

  /**
   * Pre-registers hoisted `FunctionDeclaration`s in a statement list so intra-file
   * helpers resolve even when called before their declaration.
   */
  function registerHoistedFunctions(statements, scope) {
    if (!statements) return;
    for (const stmt of statements) {
      if (ts.isFunctionDeclaration(stmt) && stmt.name) {
        scope.bindings.set(stmt.name.text, { kind: 'function', node: stmt, scope });
      }
    }
  }

  /**
   * Validates the key argument of a Storage key method call (`getItem`, `setItem`, `removeItem`).
   */
  function validateStorageKeyCall(callNode, method, keyArg, scope) {
    if (!keyArg) return;
    const evaluatedStorageKey = evaluateExpression(keyArg, scope);
    if (evaluatedStorageKey === null) {
      addViolation(
        callNode,
        'Unresolvable Dynamic Storage Key',
        `Storage call '${method}' uses an unresolvable or dynamic storage key. All persistent storage keys must be statically allowlisted.`
      );
    } else if (!ALLOWED_STORAGE_KEYS.has(evaluatedStorageKey)) {
      addViolation(
        callNode,
        'Unauthorized Persistent Storage Key',
        `Storage call '${method}' uses unauthorized key '${evaluatedStorageKey}'. Sensitive QR payload data must remain in volatile runtime memory.`,
        evaluatedStorageKey
      );
    }
  }

  function visit(node, scope) {
    // Scope-creating nodes
    if (ts.isSourceFile(node)) {
      const rootScope = createScope(null, true);
      registerHoistedFunctions(node.statements, rootScope);
      ts.forEachChild(node, (child) => visit(child, rootScope));
      return;
    }

    if (isFunctionLikeNode(node)) {
      const fnScope = createScope(scope, true);
      if (ts.isFunctionExpression(node) && node.name) {
        fnScope.bindings.set(node.name.text, { kind: 'function', node, scope: fnScope });
      }
      if (node.parameters) {
        for (const param of node.parameters) {
          bindDeclarationName(param.name, param.initializer ?? null, false, fnScope, true);
          if (param.initializer) {
            visit(param.initializer, fnScope);
          }
        }
      }
      if (node.body) {
        if (ts.isBlock(node.body)) {
          registerHoistedFunctions(node.body.statements, fnScope);
          for (const stmt of node.body.statements) {
            visit(stmt, fnScope);
          }
        } else {
          visit(node.body, fnScope);
        }
      }
      return;
    }

    if (ts.isBlock(node)) {
      const blockScope = createScope(scope, false);
      registerHoistedFunctions(node.statements, blockScope);
      for (const stmt of node.statements) {
        visit(stmt, blockScope);
      }
      return;
    }

    if (ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node)) {
      const loopScope = createScope(scope, false);
      ts.forEachChild(node, (child) => visit(child, loopScope));
      return;
    }

    if (ts.isCatchClause(node)) {
      const catchScope = createScope(scope, false);
      if (node.variableDeclaration) {
        bindDeclarationName(node.variableDeclaration.name, null, false, catchScope, true);
      }
      visit(node.block, catchScope);
      return;
    }

    if (ts.isCaseBlock(node)) {
      const caseScope = createScope(scope, false);
      ts.forEachChild(node, (child) => visit(child, caseScope));
      return;
    }

    // Track variable declarations (`const`, `let`, `var`, including ObjectBindingPattern destructuring)
    if (ts.isVariableDeclaration(node)) {
      const declList = node.parent && ts.isVariableDeclarationList(node.parent) ? node.parent : null;
      const isConst = Boolean(declList && (declList.flags & ts.NodeFlags.Const));
      const isLet = Boolean(declList && (declList.flags & ts.NodeFlags.Let));
      const targetScope = !declList || isConst || isLet ? scope : getFunctionScope(scope);

      // Visit initializer first so expressions inside it are audited in the current scope
      if (node.initializer) {
        visit(node.initializer, scope);
      }
      bindDeclarationName(node.name, node.initializer ?? null, isConst, targetScope, true);
      if (ts.isObjectBindingPattern(node.name) || ts.isArrayBindingPattern(node.name)) {
        visit(node.name, targetScope);
      }
      return;
    }

    // Track assignments (`x = ...`, `({ cookie } = document)`, `({ setItem } = localStorage)`)
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      visit(node.right, scope);
      applyAssignment(node.left, node.right, scope, true);
      visit(node.left, scope);
      return;
    }

    // 1. Check for banned APIs like sessionStorage, indexedDB, document.cookie, caches
    if (ts.isIdentifier(node)) {
      const name = node.text;
      if (BANNED_STORAGE_APIS.has(name)) {
        const parent = node.parent;
        const isPropertyAccessName = ts.isPropertyAccessExpression(parent) && parent.name === node && parent.expression !== node;
        const isPropertyAssignmentName = ts.isPropertyAssignment(parent) && parent.name === node;
        const isPropertySignatureName = ts.isPropertySignature(parent) && parent.name === node;
        const isTypeReference = ts.isTypeReferenceNode(parent) || ts.isInterfaceDeclaration(parent) || ts.isTypeAliasDeclaration(parent);
        const isImportSpecifier = ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent);
        const isBindingElement = ts.isBindingElement(parent) && (parent.propertyName === node || parent.name === node);
        const isShorthandProp = ts.isShorthandPropertyAssignment(parent) && parent.name === node;

        const isLocalCookieBinding = name === 'cookie' && Boolean(scope && lookupBinding(scope, 'cookie'));

        if (
          !isPropertyAccessName &&
          !isPropertyAssignmentName &&
          !isPropertySignatureName &&
          !isTypeReference &&
          !isImportSpecifier &&
          !isBindingElement &&
          !isShorthandProp &&
          !isLocalCookieBinding
        ) {
          addViolation(
            node,
            'Unauthorized Persistent Storage API Call',
            `Use of banned storage API '${name}'. Transient QR payload and persistent application data must conform to privacy boundaries.`
          );
        }
      }
    }

    // 2. Check for property access on document.cookie, navigator.storage (OPFS), global banned APIs, or direct localStorage properties
    if (ts.isPropertyAccessExpression(node)) {
      const propName = node.name.text;
      if (propName === 'cookie' && isDocumentObject(node.expression, scope)) {
        addViolation(
          node,
          'Unauthorized Cookie Storage Call',
          `Direct access to document.cookie is prohibited. Zero-transit privacy policy mandates volatile in-memory storage.`
        );
      } else if (propName === 'storage' && isNavigatorObject(node.expression, scope)) {
        addViolation(
          node,
          'Unauthorized Persistent Storage API Call',
          `Use of banned storage API 'navigator.storage' (OPFS). Transient QR payload and persistent application data must conform to privacy boundaries.`
        );
      } else if (BANNED_PROPERTY_STORAGE_APIS.has(propName)) {
        addViolation(
          node,
          'Unauthorized Persistent Storage API Call',
          `Use of banned storage API '${propName}'. Transient QR payload and persistent application data must conform to privacy boundaries.`
        );
      } else if (isLocalStorageObject(node.expression, scope) && !STANDARD_STORAGE_PROPERTIES.has(propName)) {
        addViolation(
          node,
          'Unauthorized Persistent Storage Key',
          `Direct property access '${propName}' on localStorage is prohibited. Persistent storage requires an allowlisted key through standard Storage methods.`,
          propName
        );
      }
    }

    // 3. Check for localStorage method calls (direct, aliased, helper returns, bracketed, and destructured/aliased methods)
    if (ts.isCallExpression(node)) {
      const expr = unwrapExpression(node.expression);
      let handled = false;

      // 3a. Direct or aliased method call: localStorage.setItem(...), s.getItem(...), templateStorage()?.getItem(...), s['setItem'](...)
      let method = null;
      let targetObj = null;

      if (ts.isPropertyAccessExpression(expr)) {
        method = expr.name.text;
        targetObj = expr.expression;
      } else if (ts.isElementAccessExpression(expr)) {
        method = evaluateExpression(expr.argumentExpression, scope);
        targetObj = expr.expression;
      }

      if (method && STORAGE_KEY_METHODS.has(method) && isLocalStorageObject(targetObj, scope)) {
        handled = true;
        if (node.arguments.length > 0) {
          validateStorageKeyCall(node, method, node.arguments[0], scope);
        }
      }

      // 3b. Destructured or aliased Storage method called directly: setItem(...), read(...)
      if (!handled) {
        const calleeBinding = classifyExpression(expr, scope);
        if (calleeBinding?.kind === 'storageMethod' && STORAGE_KEY_METHODS.has(calleeBinding.method)) {
          handled = true;
          if (node.arguments.length > 0) {
            validateStorageKeyCall(node, calleeBinding.method, node.arguments[0], scope);
          }
        }
      }

      // 3c. Indirect invocation via .call(storage, key, ...), .apply(storage, [key, ...]), or .bind(storage, key, ...) on a tracked Storage method
      if (!handled) {
        let indirectMethod = null;
        let indirectTarget = null;
        if (ts.isPropertyAccessExpression(expr)) {
          indirectMethod = expr.name.text;
          indirectTarget = expr.expression;
        } else if (ts.isElementAccessExpression(expr)) {
          indirectMethod = evaluateExpression(expr.argumentExpression, scope);
          indirectTarget = expr.expression;
        }

        if (indirectMethod === 'call' || indirectMethod === 'apply' || indirectMethod === 'bind') {
          const fnBinding = classifyExpression(indirectTarget, scope);
          if (fnBinding?.kind === 'storageMethod' && STORAGE_KEY_METHODS.has(fnBinding.method)) {
            if (node.arguments.length === 1 && ts.isSpreadElement(node.arguments[0])) {
              addViolation(
                node,
                'Unresolvable Dynamic Storage Key',
                `Storage call '${fnBinding.method}' uses an unresolvable or dynamic storage key. All persistent storage keys must be statically allowlisted.`
              );
            } else if ((indirectMethod === 'call' || indirectMethod === 'bind') && node.arguments.length > 1) {
              validateStorageKeyCall(node, fnBinding.method, node.arguments[1], scope);
            } else if (indirectMethod === 'apply' && node.arguments.length > 1) {
              const argsArray = unwrapExpression(node.arguments[1]);
              if (ts.isArrayLiteralExpression(argsArray) && argsArray.elements.length > 0) {
                validateStorageKeyCall(node, fnBinding.method, argsArray.elements[0], scope);
              } else {
                addViolation(
                  node,
                  'Unresolvable Dynamic Storage Key',
                  `Storage call '${fnBinding.method}' uses an unresolvable or dynamic storage key. All persistent storage keys must be statically allowlisted.`
                );
              }
            }
          }
        }
      }
    }

    // 4. Check for bracketed access on document.cookie, navigator.storage (OPFS), global storage APIs, and localStorage
    if (ts.isElementAccessExpression(node)) {
      const evaluatedKey = evaluateExpression(node.argumentExpression, scope);

      if (evaluatedKey === 'cookie' && isDocumentObject(node.expression, scope)) {
        addViolation(
          node,
          'Unauthorized Cookie Storage Call',
          `Direct access to document.cookie is prohibited. Zero-transit privacy policy mandates volatile in-memory storage.`
        );
      } else if (evaluatedKey === 'storage' && isNavigatorObject(node.expression, scope)) {
        addViolation(
          node,
          'Unauthorized Persistent Storage API Call',
          `Use of banned storage API 'navigator.storage' (OPFS) via bracketed access. Transient QR payload and persistent application data must conform to privacy boundaries.`
        );
      } else if (evaluatedKey !== null && BANNED_PROPERTY_STORAGE_APIS.has(evaluatedKey)) {
        addViolation(
          node,
          'Unauthorized Persistent Storage API Call',
          `Use of banned storage API '${evaluatedKey}' via bracketed access. Transient QR payload and persistent application data must conform to privacy boundaries.`
        );
      } else if (evaluatedKey === 'localStorage') {
        addViolation(
          node,
          'Unauthorized Persistent Storage API Call',
          `Bracketed access to 'localStorage' is prohibited. Use standard localStorage methods with allowlisted keys.`
        );
      } else if (isLocalStorageObject(node.expression, scope)) {
        const isStandardMethodCall =
          evaluatedKey !== null &&
          STANDARD_STORAGE_METHODS.has(evaluatedKey) &&
          isCallCallee(node);

        if (!isStandardMethodCall) {
          if (evaluatedKey === null) {
            addViolation(
              node,
              'Unresolvable Dynamic Storage Key',
              `Element access on localStorage uses an unresolvable dynamic key. All persistent storage keys must be statically allowlisted.`
            );
          } else if (!ALLOWED_STORAGE_KEYS.has(evaluatedKey)) {
            addViolation(
              node,
              'Unauthorized Persistent Storage Key',
              `Element access on localStorage uses unauthorized key '${evaluatedKey}'.`,
              evaluatedKey
            );
          }
        }
      }
    }

    ts.forEachChild(node, (child) => visit(child, scope));
  }

  visit(sourceFile, null);
  return violations;
}

/**
 * Main execution routine.
 */
export function runStorageAudit({
  files,
  scan = auditStorageFile,
  exit = process.exit,
  writeError = (line) => console.error(line),
} = {}) {
  console.log('\n=== [Pre-Build Storage Privacy AST Auditor] Scanning Source Code ===');
  console.time('Storage Audit Duration');

  let filesToScan = [];
  if (files) {
    filesToScan = files;
  } else if (process.argv.length > 2) {
    filesToScan = process.argv.slice(2).map((f) => path.resolve(f));
  } else {
    const srcDir = path.join(repoRoot, 'src');
    try {
      // walkFiles reports a missing root as empty; a missing src/ must still fail the scan.
      if (!fs.existsSync(srcDir)) throw new Error(`ENOENT: no such file or directory, scandir '${srcDir}'`);
      filesToScan = walkFiles(srcDir, { excludeDirs: EXCLUDE_DIRS });
    } catch (err) {
      writeError(`❌ [Pre-Build Storage Privacy AST Auditor] Error scanning directory: ${err instanceof Error ? err.message : String(err)}`);
      exit(1);
      return 1;
    }
  }

  const { findings: allViolations, exitCode } = runFileAudit({
    auditorName: 'Pre-Build Storage Privacy AST Auditor',
    files: filesToScan,
    scanFile: scan,
    rootDir: repoRoot,
    writeError,
  });

  console.timeEnd('Storage Audit Duration');

  if (allViolations.length > 0) {
    writeError(`\n❌ [STORAGE PRIVACY AST AUDIT FAILURE] Detected ${allViolations.length} unauthorized persistent storage violation(s):\n`);

    allViolations.forEach((v) => {
      writeError(`📍 Location:  ${v.file}:${v.line}:${v.character}`);
      writeError(`🏷️  Type:      ${v.type}`);
      if (v.key) writeError(`🔑 Key:       ${v.key}`);
      writeError(`⚠️  Message:   ${v.message}`);
      writeError(`💻 Code:      ${v.text}`);
      writeError('--------------------------------------------------\n');
    });

    writeError('💡 How to resolve:');
    writeError('   1. Ensure QR payload data remains exclusively in volatile memory (React state / closure).');
    writeError('   2. Do not use unapproved storage keys with localStorage or persistent browser storage.');
    writeError('   3. If adding an application setting, add the approved key to ALLOWED_STORAGE_KEYS in scripts/storage_privacy_ast_auditor.js.\n');
  }

  if (exitCode !== 0) {
    exit(1);
    return 1;
  }

  console.log('✅ Pre-build storage privacy AST audit passed successfully! No unauthorized storage calls found.\n');
  exit(0);
  return 0;
}

if (process.argv[1] && (process.argv[1] === import.meta.filename || process.argv[1].endsWith('storage_privacy_ast_auditor.js'))) {
  runStorageAudit();
}
