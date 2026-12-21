import { ESLint } from 'eslint';
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import { join } from 'path';

const RULE = 'qrcraftly/no-type-assertions';
const NON_NULL_RULE = '@typescript-eslint/no-non-null-assertion';
const REPO_ROOT = join(import.meta.dirname, '..');

async function ruleMessages(code: string, filePath: string, ruleId: string): Promise<string[]> {
  const results = await new ESLint().lintText(code, { filePath: join(REPO_ROOT, filePath) });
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

  it('says how to fix the error without referencing retired legacy exemptions (#1607)', async () => {
    const [message] = await ruleMessages('export const a = JSON.parse("1") as number;\n', 'src/utils/newFile.ts', RULE);
    expect(message).toContain('Fix:');
    expect(message).not.toContain('legacy-type-assertions');
  }, 30000);

  it('leaves tests alone', async () => {
    expect(await ruleErrors('export const a = JSON.parse("1") as number;\n', 'src/utils/newFile.test.ts', RULE)).toBe(0);
  }, 30000);

  it('rejects non-null assertions in app code and leaves tests alone', async () => {
    expect(await ruleErrors('export const a = (x?: string) => x!.length;\n', 'src/utils/newFile.ts', NON_NULL_RULE)).toBe(1);
    expect(await ruleErrors('export const a = (x?: string) => x!.length;\n', 'src/utils/newFile.test.ts', NON_NULL_RULE)).toBe(0);
  }, 30000);

  it('keeps eslint/legacy-type-assertions.js retired and enforces the rule on previously exempted files', async () => {
    expect(fs.existsSync(join(REPO_ROOT, 'eslint/legacy-type-assertions.js'))).toBe(false);
    expect(
      await ruleErrors('export const a = JSON.parse("1") as number;\n', 'src/components/inputs/WifiInput.tsx', RULE)
    ).toBe(1);
    expect(
      await ruleErrors('export const a = JSON.parse("1") as number;\n', 'src/context/QRContext.tsx', RULE)
    ).toBe(1);
  }, 30000);
});
