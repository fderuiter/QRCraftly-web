import { ESLint } from 'eslint';
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import { join } from 'path';
import ts from 'typescript';
import {
  LEGACY_TYPE_ASSERTION_BUDGETS,
  LEGACY_TYPE_ASSERTION_FILES,
} from '../eslint/legacy-type-assertions.js';

const RULE = 'qrcraftly/no-type-assertions';
const NON_NULL_RULE = '@typescript-eslint/no-non-null-assertion';

function isNonConstAssertion(node: ts.Node, source: ts.SourceFile): node is ts.AsExpression | ts.TypeAssertion {
  if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) {
    const isConst = ts.isTypeReferenceNode(node.type) && node.type.typeName.getText(source) === 'const';
    return !isConst;
  }
  return false;
}

function unwrapParens(node: ts.Expression): ts.Expression {
  let current = node;
  while (ts.isParenthesizedExpression(current)) {
    current = current.expression;
  }
  return current;
}

/** Counts `x as T` and `<T>x` in a file, leaving out `as const`, and finds nested double casts. */
function inspectAssertions(file: string): { count: number; doubleCasts: string[] } {
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  let count = 0;
  const doubleCasts: string[] = [];
  const visit = (node: ts.Node): void => {
    if (isNonConstAssertion(node, source)) {
      count += 1;
      const inner = unwrapParens(node.expression);
      if (isNonConstAssertion(inner, source)) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
        doubleCasts.push(`${file}:${line + 1}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { count, doubleCasts };
}

async function ruleMessages(code: string, filePath: string, ruleId: string): Promise<string[]> {
  const results = await new ESLint().lintText(code, { filePath: join(process.cwd(), filePath) });
  return results[0].messages.filter((m) => m.ruleId === ruleId).map((m) => m.message);
}

async function ruleErrors(code: string, filePath: string, ruleId: string): Promise<number> {
  return (await ruleMessages(code, filePath, ruleId)).length;
}

describe('type assertion rule (AGENTS.md: no loose assertions)', () => {
  it('rejects a type assertion in app code but allows as const', async () => {
    expect(await ruleErrors('export const a = JSON.parse("1") as number;\n', 'src/utils/newFile.ts', RULE)).toBe(1);
    expect(await ruleErrors('export const b = ["x"] as const;\n', 'src/utils/newFile.ts', RULE)).toBe(0);
  }, 30000);

  it('says how to fix the error and where the legacy list is (#1607)', async () => {
    const [message] = await ruleMessages('export const a = JSON.parse("1") as number;\n', 'src/utils/newFile.ts', RULE);
    expect(message).toContain('Fix:');
    expect(message).toContain('legacy-type-assertions');
  }, 30000);

  it('leaves tests alone', async () => {
    expect(await ruleErrors('export const a = JSON.parse("1") as number;\n', 'src/utils/newFile.test.ts', RULE)).toBe(0);
  }, 30000);

  it('rejects non-null assertions in app code and leaves tests alone', async () => {
    expect(await ruleErrors('export const a = (x?: string) => x!.length;\n', 'src/utils/newFile.ts', NON_NULL_RULE)).toBe(1);
    expect(await ruleErrors('export const a = (x?: string) => x!.length;\n', 'src/utils/newFile.test.ts', NON_NULL_RULE)).toBe(0);
  }, 30000);

  it('keeps the legacy list sorted, duplicate-free, and backed by positive integer budgets', () => {
    const sorted = [...LEGACY_TYPE_ASSERTION_FILES].sort();
    expect([...LEGACY_TYPE_ASSERTION_FILES]).toEqual(sorted);
    expect(new Set(LEGACY_TYPE_ASSERTION_FILES).size).toBe(LEGACY_TYPE_ASSERTION_FILES.length);
    for (const [file, budget] of Object.entries(LEGACY_TYPE_ASSERTION_BUDGETS)) {
      expect(Number.isInteger(budget) && budget > 0, `Invalid budget for ${file}: ${budget}`).toBe(true);
      expect(fs.existsSync(file), `Missing allowlisted file: ${file}`).toBe(true);
    }
  });

  it('only lists files that still have an assertion, so the list shrinks as they are cleaned up', () => {
    const clean = LEGACY_TYPE_ASSERTION_FILES.filter((file) => fs.existsSync(file) && inspectAssertions(file).count === 0);
    expect(clean, 'Fix: remove these files from eslint/legacy-type-assertions.js').toEqual([]);
  });

  it('enforces per-file assertion budgets and forbids nested double casts in allowlisted files', () => {
    const exceeded: string[] = [];
    const doubleCasts: string[] = [];
    for (const [file, budget] of Object.entries(LEGACY_TYPE_ASSERTION_BUDGETS)) {
      if (!fs.existsSync(file)) continue;
      const { count, doubleCasts: fileDoubleCasts } = inspectAssertions(file);
      if (count > budget) {
        exceeded.push(`${file}: ${count} assertions > budget ${budget}`);
      }
      doubleCasts.push(...fileDoubleCasts);
    }
    expect(exceeded, 'Fix: remove added type assertions or lower counts instead of exceeding budgets').toEqual([]);
    expect(doubleCasts, 'Fix: replace nested double casts (e.g. `as unknown as`) with typed guards').toEqual([]);
  });
});
